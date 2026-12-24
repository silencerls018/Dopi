import { afterEach, describe, expect, it, vi } from "vitest";
import { blankArrangement, buildArrangement, emptySection, readArrangement } from "./elevenMusicArrangement";
import { musicInput, musicOutputOptions, MUSIC_FORMATS, MEDIA_FORMATS } from "./elevenMusicOptions";
import { buildElevenMusicPlan } from "./elevenLabsMusicPlan";
import { composeElevenPlan } from "./elevenMusicPlanner";
vi.mock("./elevenLabsCatalog", () => ({ elevenLabsCredential: () => "test-only" }));
const model = "music_v2_5";
const draft = {
  ...blankArrangement(),
  styles: "民谣，钢琴",
  avoid: "电子乐",
  sections: [{ ...emptySection("Verse", 19750), lyrics: "第一行\n第二行", styles: "钢琴,小提琴", context: "medium" }],
};
afterEach(() => vi.unstubAllGlobals());

describe("Eleven Music plans and options", () => {
  it("retains v1 local vs global styles and exact millisecond lengths", () => {
    const v1 = buildArrangement("music_v1", draft);
    expect(v1).toMatchObject({
      positive_global_styles: ["民谣", "钢琴"],
      negative_global_styles: ["电子乐"],
      sections: [
        {
          positive_local_styles: ["钢琴", "小提琴"],
          section_name: "Verse",
          duration_ms: 19750,
          lines: ["第一行", "第二行"],
        },
      ],
    });
    expect(buildArrangement("music_v1", readArrangement(v1))).toEqual(v1);
  });
  it("round-trips a v2 plan mixing kept slices, lyrics and a conditioning slice", () => {
    const ref = { song_id: "source", range: { start_ms: 200, end_ms: 10200 } };
    const data = {
      ...draft,
      sections: [
        { ...emptySection(), keep: ref },
        { ...draft.sections[0], condition: ref, strength: "xhigh" },
      ],
    };
    const result = musicInput("arrange_music", model, { music_arrangement: data }, "not sent");
    expect(result.expectedMs).toBe(29750);
    expect(result.body).toEqual({
      composition_plan: {
        chunks: [
          ref,
          {
            text: "[Verse]\n第一行\n第二行",
            duration_ms: 19750,
            positive_styles: ["民谣", "钢琴", "小提琴"],
            negative_styles: ["电子乐"],
            context_adherence: "medium",
            conditioning_ref: ref,
            condition_strength: "xhigh",
          },
        ],
      },
    });
    const plan = buildArrangement(model, data);
    expect(buildArrangement(model, readArrangement(plan))).toEqual(plan);
  });
  it("enforces time, quantity, context, lyrics and style bounds", () => {
    for (const sections of [
      [],
      Array(31).fill(emptySection()),
      Array(6).fill(emptySection("Verse", 120000)),
      [emptySection("Verse", 120001)],
      [emptySection("Verse", 2999)],
      [{ ...emptySection(), context: "invalid" }],
      [{ ...emptySection(), lyrics: "a".repeat(201) }],
      [{ ...emptySection(), lyrics: Array(31).fill("a").join("\n") }],
      [{ ...emptySection(), styles: Array(51).fill("pop").join(",") }],
      [{ ...emptySection(), condition: { song_id: "id", range: { start_ms: 0, end_ms: 30001 } } }],
    ])
      expect(() => buildArrangement(model, { sections })).toThrow();
    expect(buildArrangement(model, { sections: Array(5).fill(emptySection("Verse", 120000)) }).chunks).toHaveLength(5);
  });
  it("supports appending and prepending with custom exclusions, honoring the 10 minute total", () => {
    for (const direction of ["before", "after"]) {
      const p = {
        edit_direction: direction,
        music_length_ms: 10000,
        music_context: "low",
        music_avoid: "鼓,人声",
        audio_end_seconds: 100,
      };
      const { chunks } = buildElevenMusicPlan("inpaint", p, "ambient", 5000, "id");
      expect(chunks[direction === "after" ? 0 : 1]).toEqual({ song_id: "id", range: { start_ms: 0, end_ms: 5000 } });
      expect(chunks[direction === "after" ? 1 : 0]).toMatchObject({
        context_adherence: "low",
        negative_styles: ["鼓", "人声"],
        duration_ms: 10000,
      });
      expect(() => buildElevenMusicPlan("inpaint", p, "ambient", 591000, "id")).toThrow("10 分钟");
    }
  });
  it("sends the optional previous plan for revision and does not invoke compose", async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json(buildArrangement(model, draft)));
    vi.stubGlobal("fetch", fetch);
    const edited = await composeElevenPlan({
      model,
      prompt: "增加钢琴",
      duration: 37500,
      source: draft,
      privateMode: true,
    });
    expect(edited.sections[0].lyrics).toBe(draft.sections[0].lyrics);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("https://api.elevenlabs.io/v1/music/plan?enable_logging=false");
    expect(init.redirect).toBe("error");
    expect(JSON.parse(String(init.body))).toEqual({
      model_id: model,
      prompt: "增加钢琴",
      music_length_ms: 37500,
      source_composition_plan: buildArrangement(model, draft),
    });
    await expect(composeElevenPlan({ model, prompt: " " })).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("repeats the selected slice around a generated transition without charging for invalid totals", () => {
    const p = { edit_direction: "loop", audio_start_seconds: 1, audio_end_seconds: 6, music_bridge_ms: 3500 };
    const slice = { song_id: "song", range: { start_ms: 1000, end_ms: 6000 } };
    const plan = buildElevenMusicPlan("inpaint", p, "smooth transition", 20000, "song");
    expect(plan.chunks).toMatchObject([slice, { duration_ms: 3500 }, slice]);
    expect(() => buildElevenMusicPlan("inpaint", { ...p, audio_end_seconds: 302 }, "ambient", 350000, "song")).toThrow(
      "10 分钟",
    );
  });
  it("keeps model-chosen duration, seed, upload, retention and output modes independent", () => {
    expect(musicInput("music", model, { music_auto_length: true, force_instrumental: false }, "jazz").body).toEqual({
      prompt: "jazz",
      force_instrumental: false,
    });
    expect(musicOutputOptions("music", model, { music_seed: 42, music_private: true }).options).toEqual({});
    expect(
      musicOutputOptions("arrange_music", model, {
        music_seed: "0",
        music_response: "detailed_stream",
        finetune_id: "ft",
        finetune_strength: 0.4,
      }),
    ).toMatchObject({
      endpoint: "/v1/music/detailed/stream",
      options: {
        seed: 0,
        store_for_inpainting: true,
        with_timestamps: true,
        with_waveform_visual: true,
        finetune_id: "ft",
        finetune_strength: 0.4,
      },
    });
    expect(musicOutputOptions("arrange_music", "music_v1", { respect_sections_durations: false }).options).toEqual({
      respect_sections_durations: false,
    });
    for (const p of [
      { music_seed: 2147483648 },
      { music_seed: -1 },
      { finetune_id: "f", finetune_strength: 0 },
      { music_private: true },
      { music_response: "stream", sign_with_c2pa: true },
      { output_format: "opus_48000_64", sign_with_c2pa: true },
    ])
      expect(() => musicOutputOptions("inpaint", model, p)).toThrow();
    expect(() => musicOutputOptions("music", model, { music_auto_length: true, output_format: "pcm_48000" })).toThrow(
      "声道",
    );
    expect(new Set(MUSIC_FORMATS).size).toBe(26);
    expect(new Set(MEDIA_FORMATS).size).toBe(21);
  });
});
