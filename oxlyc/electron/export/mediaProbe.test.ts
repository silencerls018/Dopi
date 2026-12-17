import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { MediaProbeError, parseFfprobeJson, probeMediaMetadata, type RunProbeProcess } from "./mediaProbe";

const videoProbeJson = JSON.stringify({
  streams: [
    {
      codec_type: "video",
      codec_name: "h264",
      width: 1920,
      height: 1080,
      avg_frame_rate: "30000/1001",
      r_frame_rate: "30/1",
    },
    {
      codec_type: "audio",
      codec_name: "aac",
      sample_rate: "48000",
      channels: 2,
    },
  ],
  format: { duration: "12.345" },
});

function expectMediaProbeError(error: unknown, code: MediaProbeError["code"]): void {
  expect(error).toBeInstanceOf(MediaProbeError);
  expect((error as MediaProbeError).code).toBe(code);
}

describe("parseFfprobeJson", () => {
  it("parses video metadata including dimensions, duration, rational fps, codecs, and audio details", () => {
    expect(parseFfprobeJson(videoProbeJson)).toEqual({
      kind: "video",
      durationSeconds: 12.345,
      width: 1920,
      height: 1080,
      fps: 30000 / 1001,
      frameCount: 370,
      frameCountEstimated: true,
      videoCodec: "h264",
      audioCodec: "aac",
      hasAudio: true,
      sampleRate: 48000,
      channels: 2,
      audioTracks: [{ index: 1, codec: 'aac', sampleRate: 48000, channels: 2 }],
    });
  });

  it("parses audio-only metadata", () => {
    const metadata = parseFfprobeJson(JSON.stringify({
      streams: [
        {
          codec_type: "audio",
          codec_name: "mp3",
          sample_rate: 44100,
          channels: 1,
        },
      ],
      format: { duration: 5.25 },
    }));

    expect(metadata).toEqual({
      kind: "audio",
      durationSeconds: 5.25,
      audioCodec: "mp3",
      hasAudio: true,
      sampleRate: 44100,
      channels: 1,
      audioTracks: [{ index: 0, codec: 'mp3', sampleRate: 44100, channels: 1 }],
    });
  });

  it("parses image/still metadata from image-like video streams without duration", () => {
    const metadata = parseFfprobeJson(JSON.stringify({
      streams: [
        {
          codec_type: "video",
          codec_name: "png",
          width: 800,
          height: 600,
          nb_frames: "1",
          avg_frame_rate: "0/0",
        },
      ],
      format: {},
    }));

    expect(metadata).toEqual({
      kind: "image",
      width: 800,
      height: 600,
      videoCodec: "png",
      hasAudio: false,
    });
  });

  it("parses delivery metadata and estimates frames only when an exact count is absent", () => {
    const metadata = parseFfprobeJson(JSON.stringify({
      streams: [{
        codec_type: "video",
        codec_name: "hevc",
        width: 3840,
        height: 2160,
        avg_frame_rate: "24/1",
        pix_fmt: "yuv420p10le",
        color_space: "bt2020nc",
        color_transfer: "smpte2084",
        color_primaries: "bt2020",
        bit_rate: "18600000",
      }],
      format: { duration: "10", format_name: "mov,mp4,m4a,3gp,3g2,mj2" },
    }));

    expect(metadata).toMatchObject({
      frameCount: 240,
      frameCountEstimated: true,
      bitDepth: 10,
      bitRate: 18_600_000,
      pixelFormat: "yuv420p10le",
      colorSpace: "bt2020nc",
      colorTransfer: "smpte2084",
      colorPrimaries: "bt2020",
      formatName: "mov,mp4,m4a,3gp,3g2,mj2",
    });
  });

  it("uses the video stream duration instead of longer container padding", () => {
    const metadata = parseFfprobeJson(JSON.stringify({
      streams: [{
        codec_type: "video",
        codec_name: "h264",
        avg_frame_rate: "24/1",
        nb_frames: "577",
        duration: "24.041667",
      }],
      format: { duration: "24.060000" },
    }));

    expect(metadata.durationSeconds).toBe(24.041667);
    expect(metadata.frameCount).toBe(577);
    expect(metadata.frameCountEstimated).toBeUndefined();
  });

  it("keeps Matroska track lengths independent when only stream end tags are present", () => {
    const metadata = parseFfprobeJson(JSON.stringify({
      streams: [
        { codec_type: "video", start_time: "0", tags: { DURATION: "00:00:01.000000000" } },
        { codec_type: "audio", start_time: "0.25", tags: { DURATION: "00:00:01.018000000" } },
      ],
      format: { format_name: "matroska,webm", duration: "1.018" },
    }));
    expect(metadata.durationSeconds).toBe(1);
    expect(metadata.audioTracks?.[0].durationSeconds).toBeCloseTo(0.768, 4);
  });

  it.each(["malformed", "00:25:00.000", "00:00:00"])("ignores invalid Matroska track end tag %s", (DURATION) => {
    const metadata = parseFfprobeJson(JSON.stringify({
      streams: [{ codec_type: "video", tags: { DURATION } }],
      format: { format_name: "matroska,webm", duration: "1.018" },
    }));
    expect(metadata.durationSeconds).toBe(1.018);
  });

  it("throws a classified invalid_probe_output error for invalid probe output", () => {
    expect(() => parseFfprobeJson("not json")).toThrow(MediaProbeError);

    try {
      parseFfprobeJson(JSON.stringify({ format: {} }));
      throw new Error("expected parse to fail");
    } catch (error) {
      expectMediaProbeError(error, "invalid_probe_output");
    }
  });
});

describe("probeMediaMetadata", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    tempDirs.splice(0).forEach((dir) => fs.rmSync(dir, { recursive: true, force: true }));
  });

  function createTempFile(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-media-probe-test-"));
    tempDirs.push(dir);
    const inputPath = path.join(dir, "input.mp4");
    fs.writeFileSync(inputPath, "not a real media file; runProcess is injected");
    return inputPath;
  }

  it("classifies a missing file as missing_file and does not call runProcess", async () => {
    const runProcess = vi.fn<RunProbeProcess>();

    await expect(probeMediaMetadata(path.join(os.tmpdir(), "missing-oxlyc-media.mp4"), { ffprobePath: "ffprobe", runProcess }))
      .rejects.toMatchObject({ code: "missing_file" });
    expect(runProcess).not.toHaveBeenCalled();
  });

  it("uses ffprobe with a spawn args array and parses stdout", async () => {
    const inputPath = createTempFile();
    const runProcess = vi.fn<RunProbeProcess>().mockResolvedValue({ code: 0, stdout: videoProbeJson, stderr: "" });

    const metadata = await probeMediaMetadata(inputPath, { ffprobePath: "/usr/local/bin/ffprobe", runProcess });

    expect(runProcess).toHaveBeenCalledTimes(1);
    expect(runProcess).toHaveBeenCalledWith("/usr/local/bin/ffprobe", [
      "-v",
      "error",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      inputPath,
    ]);
    expect(metadata.kind).toBe("video");
    expect(metadata.audioCodec).toBe("aac");
  });

  it("classifies invalid spawned probe output", async () => {
    const inputPath = createTempFile();
    const runProcess = vi.fn<RunProbeProcess>().mockResolvedValue({ code: 0, stdout: "not json", stderr: "" });

    await expect(probeMediaMetadata(inputPath, { ffprobePath: "ffprobe", runProcess }))
      .rejects.toMatchObject({ code: "invalid_probe_output" });
  });
});
