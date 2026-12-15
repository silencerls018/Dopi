import { isJsonRecord, pickUpstreamMessage } from "../jsonUtils";
import {
  SIXHOME_BASE_URL, SIXHOME_ENDPOINTS, isSixhomeLoginPage, parseSixhomeAudioUpload, parseSixhomeImageUpload,
} from "./sixhomeContract";
import { SIXHOME_IMAGE_ENDPOINTS, parseSixhomeImageTaskUpload } from "./sixhomeImageContract";
import { buildMultipartBody, ensureSixhomeSession, sixhomeFetch } from "./sixhomeSession";

const targets = {
  videoImage: { endpoint: SIXHOME_ENDPOINTS.uploadImage, page: SIXHOME_ENDPOINTS.createPage,
    field: "imgfile", unit: "张参考图", parse: parseSixhomeImageUpload },
  videoAudio: { endpoint: SIXHOME_ENDPOINTS.uploadAudio, page: SIXHOME_ENDPOINTS.createPage,
    field: "file", unit: "段自定义音频", parse: parseSixhomeAudioUpload },
  imageReference: { endpoint: SIXHOME_IMAGE_ENDPOINTS.uploadImage, page: SIXHOME_IMAGE_ENDPOINTS.createPage,
    field: "file", unit: "张参考图", parse: parseSixhomeImageTaskUpload },
};

export type SixhomeUploadAttempt = {
  slot: number;
  fileName: string;
  endpoint: string;
  sentBytes: number;
  status?: number;
  redirectPath?: string;
  loginRequired?: boolean;
  contentType?: string;
  responseBytes?: number;
  fileId?: number;
};

function httpFailure(status: number): string {
  if (status === 403) return "6home 拒绝了上传，请检查账号的上传权限。";
  if (status === 413) return "文件超过服务端的上传限制，请缩小文件后重试。";
  if (status === 429) return "上传请求过于频繁，请稍后重试。";
  if (status >= 500) return "6home 上传服务暂时不可用，请稍后重试。";
  return "6home 未接受这次上传。";
}

export async function uploadSixhomeFile(
  kind: keyof typeof targets,
  slot: number,
  file: { fileName: string; contentType: string; bytes: Buffer },
  attempts: SixhomeUploadAttempt[],
): Promise<{ fileId: number; payload: unknown }> {
  const target = targets[kind];
  const label = `6home 第 ${slot} ${target.unit}上传失败`;
  const { body, contentType } = buildMultipartBody({}, [{ ...file, field: target.field }]);
  const headers = {
    "Content-Type": contentType, Accept: "application/json", Referer: new URL(target.page, SIXHOME_BASE_URL).href,
  };

  async function post() {
    const attempt: SixhomeUploadAttempt = {
      slot, fileName: file.fileName, endpoint: target.endpoint, sentBytes: file.bytes.byteLength,
    };
    attempts.push(attempt);
    let res: Awaited<ReturnType<typeof sixhomeFetch>>;
    try {
      res = await sixhomeFetch(target.endpoint, { method: "POST", headers, body });
    } catch (cause) {
      throw new Error(`${label}。上传连接失败，请检查网络后重试。`, { cause });
    }
    const finalPath = new URL(res.finalUrl || target.endpoint, SIXHOME_BASE_URL).pathname;
    Object.assign(attempt, { status: res.status, contentType: res.contentType, responseBytes: res.bytes.length });
    if (finalPath !== target.endpoint) attempt.redirectPath = finalPath;
    const text = res.bytes.toString("utf8").trim(); // trim also removes a leading UTF-8 BOM.
    const canBeLoginPage = (res.status >= 200 && res.status < 400) || res.status === 403;
    const needsLogin = res.status === 401 || (canBeLoginPage && isSixhomeLoginPage(finalPath, text.startsWith("<") ? text : ""));
    if (needsLogin) attempt.loginRequired = true;
    return { status: res.status, contentType: res.contentType, text, needsLogin, attempt };
  }

  let reply = await post();
  const failure = (reason: string) => new Error(`${label}（HTTP ${reply.status}）。${reason}`);
  if (reply.needsLogin) {
    const hint = "请重新登录 6home 后再试。";
    try {
      await ensureSixhomeSession();
    } catch {
      throw failure(hint);
    }
    reply = await post();
    if (reply.needsLogin) throw failure(hint);
  }

  let payload: unknown;
  try { payload = JSON.parse(reply.text); } catch { /* Some responses are HTML or empty. */ }
  if (reply.status < 200 || reply.status >= 300) {
    const detail = isJsonRecord(payload) ? pickUpstreamMessage(payload).slice(0, 200) : "";
    throw failure(detail || httpFailure(reply.status));
  }
  if (!reply.text) throw failure("上传接口返回了空响应，请稍后重试。");
  if (!isJsonRecord(payload)) {
    throw failure(reply.text.startsWith("<") || reply.contentType === "text/html"
      ? "上传接口返回了网页，请检查 6home 的连接状态。"
      : "上传接口返回的数据格式异常，请检查 6home 的连接状态。");
  }
  try {
    const { fileId } = target.parse(payload);
    reply.attempt.fileId = fileId;
    return { fileId, payload };
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message.replace(/^(?:6home )?(?:参考图|自定义音频)上传失败：/u, "") : "上传结果缺少有效的文件编号。";
    throw failure(reason.slice(0, 200));
  }
}
