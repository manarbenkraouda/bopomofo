// Handwriting of Traditional characters (TOCFL write mode), graded stroke by stroke.
// The stroke data (public/data/hanzi/<code point>.json, built by backend/tools/build_tocfl.py) has, for each stroke in
// writing order, its outline ("s", an SVG path) and its centerline ("m"), in a 1024 box with y up and the baseline at
// 900. The learner writes on the Pad (a 2150 box, y down, as for Bopomofo).
//
// A character has up to 32 strokes, too many for the matcher of the Bopomofo symbols, which tries every way to pair the
// drawn strokes with the expected ones. Here each stroke is checked when the pen lifts, against the next expected stroke,
// with the same measure and limits as the Bopomofo strokes (lib/matcher.js): the mean distance between 24 points along
// both strokes, over the size of the character. So the order is checked as the learner writes: a stroke that fits a later
// stroke better is an order error.
import { BOX, dirWord, resample, shapeHint, type Pt } from "./matcher";

export type HanziData = { s: string[]; m: [number, number][][] };
export type StrokeStatus = "ok" | "rough" | "reversed" | "order" | "wrong";
/** accepted: the stroke is drawn and the next one is expected. drawnAs: the stroke it fits instead (order). */
export type StrokeCheck = { status: StrokeStatus; accepted: boolean; hint: string | null; drawnAs?: number };

const OK = 0.13;
const ROUGH = 0.24;
const N = 24;
/** A later stroke that fits this much better than the expected one was written out of order. */
const BETTER = 0.6;
const SCALE = BOX / 1024;
const BASELINE = 900;

export const hanziUrl = (c: string) => "/data/hanzi/" + c.codePointAt(0)!.toString(16) + ".json";

/** The SVG transform that draws the outlines of the data in the Pad box. */
export const PAD_TRANSFORM = "matrix(" + [SCALE, 0, 0, -SCALE, 0, BASELINE * SCALE].join(",") + ")";

/** The centerlines in Pad coordinates. */
export const centerlines = (d: HanziData): Pt[][] =>
  d.m.map((s) => s.map(([x, y]) => [x * SCALE, (BASELINE - y) * SCALE] as Pt));

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const length = (pts: Pt[]) => pts.slice(1).reduce((sum, p, i) => sum + dist(p, pts[i]), 0);

/** The size of the character: the larger side of the box around its strokes, and at least half the Pad. */
export function glyphSize(strokes: Pt[][]): number {
  const xs = strokes.flat().map((p) => p[0]);
  const ys = strokes.flat().map((p) => p[1]);
  return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), BOX / 2);
}

function cost(u: Pt[], t: Pt[], D: number) {
  let fwd = 0;
  let rev = 0;
  for (let k = 0; k < N; k++) {
    fwd += dist(u[k], t[k]);
    rev += dist(u[N - 1 - k], t[k]);
  }
  return { fwd: fwd / N / D, rev: rev / N / D };
}

const center = (pts: Pt[]): Pt => {
  const r = resample(pts);
  return [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length];
};

/** How far a drawn stroke sits from its template stroke (the move between their centers). */
export const strokeShift = (drawn: Pt[], template: Pt[]): Pt => {
  const a = center(drawn);
  const b = center(template);
  return [a[0] - b[0], a[1] - b[1]];
};

/**
 * Check one drawn stroke against stroke "index" of the character (strokes: the centerlines, in Pad coordinates).
 * shift: the mean shift of the strokes already accepted. A learner who writes the whole character a little off-center
 * puts every stroke off by the same amount; taking it out keeps a stroke from matching its neighbour instead.
 */
export function checkStroke(drawn: Pt[], strokes: Pt[][], index: number, shift: Pt = [0, 0]): StrokeCheck {
  const D = glyphSize(strokes);
  const u = resample(drawn.map(([x, y]) => [x - shift[0], y - shift[1]] as Pt));
  const t = resample(strokes[index]);
  const c = cost(u, t, D);
  // The best later stroke: when it fits much better, the learner skipped ahead.
  let later: { k: number; fwd: number } | null = null;
  for (let k = index + 1; k < strokes.length; k++) {
    const f = cost(u, resample(strokes[k]), D).fwd;
    if (f <= OK && (!later || f < later.fwd)) later = { k, fwd: f };
  }
  if (later && later.fwd < BETTER * c.fwd) return { status: "order", accepted: false, hint: null, drawnAs: later.k };
  if (c.fwd <= OK) return { status: "ok", accepted: true, hint: null };
  // A long stroke written backwards. A dot or a short stroke is too short to say which way it went.
  const long = length(strokes[index]) > D * 0.15;
  if (long && c.rev < c.fwd && c.rev <= ROUGH)
    return { status: "reversed", accepted: false, hint: "write it " + dirWord(t[0], t[N - 1]) };
  if (c.fwd <= ROUGH) return { status: "rough", accepted: true, hint: shapeHint(u, t, D, false) };
  return { status: "wrong", accepted: false, hint: shapeHint(u, t, D, c.rev < c.fwd) };
}

/** The message for a stroke check, for the learner. n: the stroke number (from 1). */
export function strokeMessage(r: StrokeCheck, n: number): string {
  if (r.status === "order") return "That is stroke " + ((r.drawnAs ?? 0) + 1) + ". Write stroke " + n + " first.";
  if (r.status === "reversed") return "Stroke " + n + " goes the wrong way: " + r.hint + ".";
  if (r.status === "rough") return "Stroke " + n + " is close, but " + r.hint + ".";
  if (r.status === "wrong") return "Stroke " + n + " does not match: " + r.hint + ".";
  return "";
}
