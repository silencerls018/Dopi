import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from 'node:child_process';
import { resolveFfmpegPath } from './export/ffmpegPath';
import { sixhomeShot4kDelivery } from './shared/sixhomeShot4k';
import { fitSixhomeShot4kImage } from './assets/sixhomeShot4kImage';
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProject, buildProfileTaskResult, importRemoteAsset, listProjectAssets, localizeTaskAsset, localizedTaskAssetFileName } from "./runtime";
import { importLocalFile } from "./assets/localFileImport";
import { organizeMedia } from './assets/managedMedia';
import { resolveProjectRelativePath } from './projects/repository';
import { downloadWorkflowOutput, workflowOutputPlacement } from "./comfyui/workflowOutputs";
import { localAssetUrl } from "./assets/assetPaths";
import { activateSceneFolder, renameSceneFolder } from "./workspace/sceneFolder";

vi.mock("./export/mediaProbe", () => ({
  probeMediaMetadata: vi.fn(async () => ({ kind: "video", hasAudio: false, durationSeconds: 3.0625 })),
}));

vi.mock("./review/reviewTrace", () => ({
  scheduleTechnicalReview: vi.fn(),
}));

type AssetRecord = {
  data: {
    relativePath: string;
    absolutePath: string;
    url: string;
    contentType: string;
  };
};

const tempRoots: string[] = [];
let mockedDocumentsRoot = "";
let mockedUserDataRoot = "";

vi.mock("electron", () => ({
  app: {
    getPath: (name: string) => {
      if (name === "documents") return mockedDocumentsRoot;
      if (name === "userData") return mockedUserDataRoot;
      return mockedUserDataRoot;
    },
    getAppPath: () => process.cwd(),
  },
}));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-05-31T12:00:00Z"));
  mockedDocumentsRoot = makeTempDir("oxlyc-runtime-assets-documents-");
  mockedUserDataRoot = makeTempDir("oxlyc-runtime-assets-user-data-");
  delete process.env.OXLYC_PROJECTS_DIR;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete process.env.OXLYC_PROJECTS_DIR;
  for (const root of tempRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function makeTempDir(name = "oxlyc-runtime-assets-test-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), name));
  tempRoots.push(dir);
  return dir;
}

function createWorkspace(): { id: string; rootPath: string } {
  const rootPath = makeTempDir();
  const project = createProject({ rootPath, name: "Asset Workspace", payload: {} });
  return { id: project.id, rootPath };
}

describe("runtime workspace asset storage", () => {
  it('delivers the full 5504x3072 drawing on a centered white 3840x2160 PNG, preserving ordinary files and the original order', async () => {
    vi.useRealTimers()
    const workspace = createWorkspace(), binary = resolveFfmpegPath(), rawFile = path.join(makeTempDir(), 'provider.png')
    execFileSync(binary, ['-v','error','-f','lavfi','-i','color=black:s=5504x3072,drawbox=x=0:y=0:w=100:h=3072:color=red:t=fill',
      '-frames:v','1','-threads','2',rawFile], {windowsHide:true})
    const original = fs.readFileSync(rawFile), providerUrl = 'https://example.com/sixhome/2176.png'
    const download = vi.fn(async () => new Response(original, {headers:{'content-type':'image/png'}}))
    vi.stubGlobal('fetch', download)
    const extras = {shotBlockingWhiteBase:true, resolution:'2160p', aspect_ratio:'16:9', sceneName:'1-1', nodeTitle:'站位'}
    const request = {kind:'image_edit' as const, prompt:'move one actor', extras}
    const owner = {projectId:workspace.id, nodeId:'shot-image', wantedKind:'image' as const,
      vendor:{key:'sixhome'} as Parameters<typeof buildProfileTaskResult>[0]['vendor'],
      taskIdFallback:'2176', mapping:{statusMapping:{succeeded:['succeeded']}} as Parameters<typeof buildProfileTaskResult>[0]['mapping'],
      operation:{response_mapping:{task_id:'submit_id',status:'gen_status',image_url:'image_url'}} as Parameters<typeof buildProfileTaskResult>[0]['operation'],
      response:{submit_id:'2176',gen_status:'succeeded',image_url:[providerUrl]}}
    const ordinary = (await buildProfileTaskResult({...owner,request:{...request,extras:{...extras,shotBlockingWhiteBase:false}}})).result.assets[0]
    const run = () => buildProfileTaskResult({...owner,request:{...request, extras:{...extras,deferAssetLocalization:true}}})
    const {result} = await run(), asset = result.assets[0]
    expect(result.id).toBe('2176')
    expect(asset).toMatchObject({width:3840,height:2160,providerUrl})
    expect(asset.url).not.toBe(ordinary.url)
    const file = (url: string) => resolveProjectRelativePath(workspace.id, decodeURIComponent(new URL(url).pathname).split('/').slice(2).join('/'))
    expect(fs.readFileSync(file(ordinary.url)).equals(original)).toBe(true)
    const output = fs.readFileSync(file(asset.url))
    expect([output.readUInt32BE(16),output.readUInt32BE(20)]).toEqual([3840,2160])
    expect((await fitSixhomeShot4kImage(output)).bytes).toBe(output)
    const smaller = fs.readFileSync(path.join(process.cwd(),'tests/ux/fixtures/reference-a.png'))
    expect(await fitSixhomeShot4kImage(smaller)).toMatchObject({width:smaller.readUInt32BE(16),height:smaller.readUInt32BE(20)})
    expect((await fitSixhomeShot4kImage(smaller)).bytes).toBe(smaller)
    const pixels = execFileSync(binary, ['-v','error','-i',file(asset.url),'-vf','crop=1:2160:2:0,format=rgb24','-frames:v','1','-f','rawvideo','pipe:1'], {windowsHide:true})
    const rgb = (row:number) => Array.from(pixels.subarray(row * 3, row * 3 + 3))
    expect(rgb(0)).toEqual([255,255,255])
    expect(rgb(2159)).toEqual([255,255,255])
    expect(rgb(1080)[0]).toBeGreaterThan(245)
    expect(rgb(1080)[1]).toBeLessThan(10)
    expect((await run()).result.assets[0].url).toBe(asset.url)
    expect(download).toHaveBeenCalledTimes(2)
    expect(sixhomeShot4kDelivery('sixhome',{...request,extras:{...extras,quality:'1080p'}})).toBe(false)
    expect(sixhomeShot4kDelivery('sixhome',{...request,kind:'text_to_image'})).toBe(false)
    expect(sixhomeShot4kDelivery('other',request)).toBe(false)
    expect(sixhomeShot4kDelivery('sixhome',{...request,extras:{...extras,aspect_ratio:'1:1'}})).toBe(false)
  }, 30000)
  it("keeps managed files accessible after classification, rename, collisions and project listing", async () => {
    const parentPath = makeTempDir();
    const project = createProject({ parentPath, name: "A", payload: {} });
    const root = path.join(parentPath, "A");
    const imported = async () => await importLocalFile({ projectId: project.id, fileName: "123.png",
      contentType: "image/png", bytes: new Uint8Array([1,2,3]) }) as AssetRecord;
    const first = await imported();
    const second = await imported();
    expect(first.data.relativePath).toBe("素材/未分类/123.png");
    expect(second.data.relativePath).toBe("素材/未分类/123(1).png");
    const key = decodeURIComponent(new URL(first.data.url).pathname).split("/").slice(2).join("/");
    expect(organizeMedia(root, key, "老街", "scene")?.relativePath).toBe("素材/场景/老街.png");
    expect(fs.existsSync(first.data.absolutePath)).toBe(false);
    expect(fs.readFileSync(resolveProjectRelativePath(project.id, key))).toEqual(Buffer.from([1,2,3]));
    expect(listProjectAssets({projectId: project.id}).items.find(asset => asset.name === "老街.png")?.data.url).toBe(first.data.url);
    const generated = await importRemoteAsset({ projectId: project.id, url: "data:image/png;base64,aGk=",
      nodeTitle: "夜景", kind: "generated", sceneName: "1-1" }) as AssetRecord;
    expect(generated.data.relativePath).toBe("成果/1-1/图片/夜景.png");
    const restored = organizeMedia(root, key, "123", null);
    expect(restored?.relativePath).toBe("素材/未分类/123.png");
    expect(organizeMedia(root, key, "123", null)).toEqual(restored);
    expect(fs.readFileSync(second.data.absolutePath)).toEqual(Buffer.from([1,2,3]));
  });

  it("copies an external project reference and keeps generated URLs valid when the scene moves", async () => {
    const parentPath = makeTempDir();
    const source = createProject({ parentPath, name: "外部", payload: {} });
    const target = createProject({ parentPath, name: "A", payload: {} });
    const original = path.join(parentPath, "外部", "原图.png");
    fs.writeFileSync(original, "independent");
    const asset = await importRemoteAsset({ projectId: target.id, url: localAssetUrl(source.id, "原图.png"), copyToProject: true }) as AssetRecord;
    expect(asset.data.relativePath).toBe("素材/未分类/原图.png");
    fs.unlinkSync(original);
    expect(fs.readFileSync(asset.data.absolutePath, "utf8")).toBe("independent");
    activateSceneFolder(target.id, "1-1");
    const output = await importRemoteAsset({ projectId: target.id, url: "data:video/mp4;base64,aGk=", nodeTitle: "镜头" }) as AssetRecord;
    const key = new URL(output.data.url).pathname.split("/").slice(2).join("/");
    renameSceneFolder(target.id, "1-1", "2-1");
    expect(resolveProjectRelativePath(target.id, key)).toBe(path.join(parentPath, "A", "成果", "2-1", "视频", "镜头.mp4"));
    expect(organizeMedia(path.join(parentPath, "A"), key, "SHOT", undefined)?.title).toBe("SHOT");
    expect(organizeMedia(path.join(parentPath, "A"), key, "shot", undefined)?.relativePath).toBe("成果/2-1/视频/shot.mp4");
  });

  it("archives a ComfyUI output under its owning scene and reuses it after a rename", async () => {
    const parentPath = makeTempDir();
    const project = createProject({ parentPath, name: "A", payload: { generationCanvases:
      [{ id: "canvas", name: "1-2", snapshot: { nodes: [{ id: "workflow", title: "特写" }] } }] } });
    const root = path.join(parentPath, "A");
    const placement = workflowOutputPlacement(root, { projectId: project.id, canvasId: "canvas", nodeId: "workflow" }, "工作流");
    const download = vi.fn(async () => new Response("video"));
    vi.stubGlobal("fetch", download);
    const output = { id: "clip", nodeId: "42", filename: "vendor.mp4", kind: "video" as const };
    const pull = () => downloadWorkflowOutput(project.id, root, "http://localhost", "run", output, placement);
    const result = await pull();
    const key = "assets/generated/comfyui/run/clip-vendor.mp4";
    expect(resolveProjectRelativePath(project.id, key)).toBe(path.join(root, "成果", "1-2", "视频", "特写.mp4"));
    organizeMedia(root, key, "新名字", undefined);
    expect((await pull()).url).toBe(result.url);
    expect(download).toHaveBeenCalledTimes(1);
  });

  it("keeps provider video filename extensions when localizing task assets", () => {
    expect(
      localizedTaskAssetFileName(
        "video",
        "http://127.0.0.1:8188/view?filename=ComfyUI_00123_.webm&subfolder=&type=output",
        123,
      ),
    ).toBe("video-123.webm");
    expect(localizedTaskAssetFileName("video", "https://cdn.example.com/result.mov", 123)).toBe("video-123.mov");
    expect(localizedTaskAssetFileName("video", "https://cdn.example.com/result", 123)).toBe("video-123.mp4");
  });

  it("includes probed video duration when localizing task assets", async () => {
    const workspace = createWorkspace();

    const asset = await localizeTaskAsset(
      workspace.id,
      "data:video/mp4;base64,aGVsbG8=",
      "video",
      "node-1",
    );

    expect(asset.url).toContain("oxlyc-local://asset/");
    expect(asset.durationSeconds).toBe(3.0625);
  });

  it("通道给了成品名 → 落盘就用那个名字（6home：节点的文件名）", async () => {
    const workspace = createWorkspace();

    const asset = (await localizeTaskAsset(
      workspace.id,
      "data:image/png;base64,aGVsbG8=",
      "image",
      "node-1",
      undefined,
      "1-1",
      "生成任务",
      "22 社区调解室.png",
    )) as AssetRecord & { assetName?: string | null };

    // 落盘文件名就是节点的文件名（平台只清 < > : " / \ | ? * 与控制字符，空格/中文原样保留）。
    expect(asset.assetName).toBe("22 社区调解室.png");
    expect(decodeURIComponent(asset.url)).toContain("/1-1/images/22 社区调解室.png");
  });

  it("通道用 response_mapping.asset_name 给出成品名 → 资产带上它并按它落盘", async () => {
    const workspace = createWorkspace();

    const result = await buildProfileTaskResult({
      response: {
        submit_id: "9667",
        gen_status: "succeeded",
        image_url: ["data:image/png;base64,aGVsbG8="],
        asset_name: "22 社区调解室.png",
      },
      mapping: { statusMapping: { succeeded: ["succeeded"] } } as unknown as Parameters<typeof buildProfileTaskResult>[0]["mapping"],
      operation: {
        response_mapping: { task_id: "submit_id", status: "gen_status", image_url: "image_url", asset_name: "asset_name" },
      } as unknown as Parameters<typeof buildProfileTaskResult>[0]["operation"],
      request: { kind: "text_to_image", prompt: "", extras: { sceneName: "1-1" } } as unknown as Parameters<typeof buildProfileTaskResult>[0]["request"],
      taskIdFallback: "9667",
      wantedKind: "image",
      projectId: workspace.id,
      nodeId: "node-1",
    });

    expect(result.result.assets[0]?.assetName).toBe("22 社区调解室.png");
    expect(decodeURIComponent(String(result.result.assets[0]?.url))).toContain("/1-1/images/22 社区调解室.png");
  });

  it("writes generated remote assets under assets/generated/YYYY-MM-DD", async () => {
    const workspace = createWorkspace();

    const asset = (await importRemoteAsset({
      projectId: workspace.id,
      url: "data:image/png;base64,aGVsbG8=",
      fileName: "render.png",
      kind: "generated",
    })) as AssetRecord;

    expect(asset.data.relativePath).toBe("assets/generated/images/2026-05-31/render.png");
    expect(asset.data.absolutePath).toBe(path.join(workspace.rootPath, "assets", "generated", "images", "2026-05-31", "render.png"));
    expect(fs.readFileSync(asset.data.absolutePath, "utf8")).toBe("hello");
    expect(asset.data.url).toBe(`oxlyc-local://asset/${encodeURIComponent(workspace.id)}/assets/generated/images/2026-05-31/render.png`);
  });

  it("uses the submitting node title for the physical file and preserves dotted names", async () => {
    const workspace = createWorkspace();
    const output = { projectId: workspace.id, url: "data:video/mp4;base64,aGVsbG8=",
      fileName: "vendor-482.mp4", nodeTitle: "雨夜.近景", ownerNodeId: "v", sceneName: "1-1", kind: "generated" };
    const first = await importRemoteAsset(output) as AssetRecord;
    const second = await importRemoteAsset(output) as AssetRecord;
    expect(first.data.relativePath).toBe("1-1/videos/雨夜.近景.mp4");
    expect(second.data.relativePath).toBe("1-1/videos/雨夜.近景-2.mp4");
    expect(fs.existsSync(first.data.absolutePath)).toBe(true);
  });

  it("writes scene-owned images and videos into the named scene folders", async () => {
    const workspace = createWorkspace();
    const image = (await importRemoteAsset({
      projectId: workspace.id,
      url: "data:image/png;base64,aGVsbG8=",
      fileName: "frame.png",
      kind: "generated",
      sceneName: "1-1",
    })) as AssetRecord;
    const video = (await importRemoteAsset({
      projectId: workspace.id,
      url: "data:video/mp4;base64,aGVsbG8=",
      fileName: "clip.mp4",
      kind: "generated",
      sceneName: "1-1",
    })) as AssetRecord;

    expect(image.data.relativePath).toBe("1-1/images/frame.png");
    expect(video.data.relativePath).toBe("1-1/videos/clip.mp4");
    expect(fs.existsSync(path.join(workspace.rootPath, "1-1", "images", "frame.png"))).toBe(true);
    expect(fs.existsSync(path.join(workspace.rootPath, "1-1", "videos", "clip.mp4"))).toBe(true);
  });

  it("routes generated assets without an explicit scene through the active scene", async () => {
    const workspace = createWorkspace();
    activateSceneFolder(workspace.id, "1-2");
    const asset = (await importRemoteAsset({
      projectId: workspace.id,
      url: "data:image/png;base64,aGVsbG8=",
      fileName: "active.png",
      kind: "generated",
    })) as AssetRecord;
    expect(asset.data.relativePath).toBe("1-2/images/active.png");
  });

  it("accepts magic-verified PNG bytes when a provider CDN mislabels them as text/plain", async () => {
    const workspace = createWorkspace();
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(png, {
      status: 200,
      headers: { "content-type": "text/plain" },
    })));

    const asset = await importRemoteAsset({
      projectId: workspace.id,
      url: "https://libtv-res.liblib.art/result.png",
      fileName: "result.png",
      kind: "generated",
    }) as AssetRecord;

    expect(asset.data.contentType).toBe("image/png");
    expect(fs.readFileSync(asset.data.absolutePath)).toEqual(png);
  });

  it("still rejects text/plain responses whose bytes are not recognizable media", async () => {
    const workspace = createWorkspace();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("not an image", {
      status: 200,
      headers: { "content-type": "text/plain" },
    })));

    await expect(importRemoteAsset({
      projectId: workspace.id,
      url: "https://example.com/fake.png",
      fileName: "fake.png",
    })).rejects.toThrow("Unsupported content type: text/plain");
  });

  it("writes imported user files under assets/imported/YYYY-MM-DD", async () => {
    const workspace = createWorkspace();

    const asset = (await importLocalFile({
      projectId: workspace.id,
      bytes: new Uint8Array([1, 2, 3]),
      contentType: "image/png",
      fileName: "photo.png",
    })) as AssetRecord;

    expect(asset.data.relativePath).toBe("assets/imported/2026-05-31/photo.png");
    expect(asset.data.absolutePath).toBe(path.join(workspace.rootPath, "assets", "imported", "2026-05-31", "photo.png"));
    expect([...fs.readFileSync(asset.data.absolutePath)]).toEqual([1, 2, 3]);
  });

  it("restores imported asset metadata when listing project assets", async () => {
    const workspace = createWorkspace();

    await importLocalFile({
      projectId: workspace.id,
      bytes: new Uint8Array([1, 2, 3]),
      contentType: "image/png",
      fileName: "photo.png",
      kind: "upload",
    });
    await importRemoteAsset({
      projectId: workspace.id,
      url: "data:image/png;base64,aGVsbG8=",
      fileName: "capture.png",
      kind: "browser-capture",
    });
    await importLocalFile({
      projectId: workspace.id,
      bytes: new Uint8Array([4, 5, 6]),
      contentType: "image/png",
      fileName: "box.png",
      kind: "browser-upload",
    });

    const listed = listProjectAssets({ projectId: workspace.id, limit: 20 });

    expect(listed.items.map((item) => item.name).sort()).toEqual(["box.png", "capture.png", "photo.png"]);
    expect(listed.items.find((item) => item.name === "photo.png")?.data.kind).toBe("upload");
    expect(listed.items.find((item) => item.name === "capture.png")?.data.kind).toBe("browser-capture");
    expect(listed.items.find((item) => item.name === "box.png")?.data.kind).toBe("browser-upload");
    expect(listed.items.every((item) => !item.name.endsWith(".meta"))).toBe(true);
  });

  it("dedupes colliding generated asset filenames", async () => {
    const workspace = createWorkspace();

    await importRemoteAsset({ projectId: workspace.id, url: "data:image/png;base64,Zmlyc3Q=", fileName: "render.png" });
    const second = (await importRemoteAsset({ projectId: workspace.id, url: "data:image/png;base64,c2Vjb25k", fileName: "render.png" })) as AssetRecord;

    expect(second.data.relativePath).toBe("assets/generated/images/2026-05-31/render-2.png");
    expect(fs.readFileSync(second.data.absolutePath, "utf8")).toBe("second");
  });
});
