import { describe, expect, test } from "bun:test";
import { bandsUpTo, poolOf, readChoices, typeChoices, type TocflChar, type TocflData } from "./tocfl";

const ch = (char: string, band: TocflChar["band"], over: Partial<TocflChar> = {}): TocflChar => ({
  char,
  level: "1",
  band,
  zhuyin: "ㄕˋ",
  english: char + " meaning",
  word: null,
  word_zhuyin: null,
  word_english: null,
  sound_alikes: [],
  strokes: 9,
  stroke_order: "tw",
  ...over,
});

const data: TocflData = {
  about: "",
  bands: [],
  chars: [ch("是", "A1"), ch("事", "A1"), ch("市", "A2"), ch("試", "A2"), ch("室", "B1"), ch("示", "C1")],
};

describe("TOCFL pool", () => {
  test("a target keeps its level and every level below it", () => {
    expect(bandsUpTo("A2")).toEqual(["A1", "A2"]);
    expect(poolOf(data, "A2").map((c) => c.char)).toEqual(["是", "事", "市", "試"]);
    expect(poolOf(data, "C2")).toHaveLength(6);
  });

  test("wrong choices never come from a higher level", () => {
    const pool = poolOf(data, "A2");
    const target = { ...pool[0], sound_alikes: ["示", "室", "事", "市"] };
    for (let i = 0; i < 20; i++) {
      const chars = typeChoices(target, pool).map((c) => c.char);
      expect(chars).toContain("是");
      expect(chars.some((c) => c === "室" || c === "示")).toBe(false);
      expect(readChoices(target, pool).every((c) => c.band === "A1" || c.band === "A2")).toBe(true);
    }
  });

  test("the typing choices start with the sound-alikes", () => {
    const pool = poolOf(data, "C2");
    const target = { ...pool[0], sound_alikes: ["事", "市", "試"] };
    expect(new Set(typeChoices(target, pool).map((c) => c.char))).toEqual(new Set(["是", "事", "市", "試"]));
  });
});
