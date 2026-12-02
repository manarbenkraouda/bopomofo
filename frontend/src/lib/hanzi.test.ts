import { describe, expect, test } from "bun:test";
import { centerlines, checkStroke, PAD_TRANSFORM, type HanziData } from "./hanzi";
import type { Pt } from "./matcher";

// 十: a horizontal stroke, then a vertical one (data coordinates: 1024 box, y up, baseline at 900).
const shi: HanziData = {
  s: ["", ""],
  m: [
    [
      [100, 440],
      [920, 440],
    ],
    [
      [512, 820],
      [512, -40],
    ],
  ],
};
const T = centerlines(shi);
const line = (a: Pt, b: Pt): Pt[] =>
  Array.from({ length: 12 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / 11, a[1] + ((b[1] - a[1]) * i) / 11]);

describe("handwriting check", () => {
  test("the data is drawn in the Pad box with y down", () => {
    expect(T[0][0][1]).toBeCloseTo((900 - 440) * (2150 / 1024));
    expect(T[1][0][1]).toBeLessThan(T[1][1][1]);
    expect(PAD_TRANSFORM.startsWith("matrix(")).toBe(true);
  });

  test("a stroke on the expected one is accepted", () => {
    expect(checkStroke(T[0], T, 0)).toMatchObject({ status: "ok", accepted: true });
    const shaky = T[0].map(([x, y]) => [x, y + 120] as Pt);
    expect(checkStroke(line(shaky[0], shaky[1]), T, 0).accepted).toBe(true);
  });

  test("a later stroke first is an order error, a backwards stroke is reversed", () => {
    expect(checkStroke(line(T[1][0], T[1][1]), T, 0)).toMatchObject({ status: "order", accepted: false, drawnAs: 1 });
    const back = checkStroke(line(T[0][1], T[0][0]), T, 0);
    expect(back).toMatchObject({ status: "reversed", accepted: false });
    expect(back.hint).toBe("write it left to right");
  });

  test("a stroke elsewhere does not match", () => {
    const r = checkStroke(line([100, 2000], [400, 2050]), T, 0);
    expect(r.accepted).toBe(false);
    expect(r.status).toBe("wrong");
  });
});
