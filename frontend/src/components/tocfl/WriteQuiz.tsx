"use client";
// TOCFL handwriting (beta): see the meaning and the word of a character, and write it by hand, stroke by stroke.
// Each stroke is checked when the pen lifts (lib/hanzi.ts): a right stroke stays, drawn in its clean shape, and the next
// one is expected; a wrong one is shown in red with the reason (shape, direction, or order) and must be written again.
// After 3 misses on one stroke, or with H, the next stroke is shown: the character then counts as helped.
// Trace (T, or ?learn=1 from the coach) shows the whole character in grey: a copy to learn it, not a test.
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ttsUrl, type Unit } from "@/lib/api";
import { playAudio } from "@/lib/audio";
import { FocusChip, useFocus } from "@/lib/focus";
import {
  centerlines,
  checkStroke,
  hanziUrl,
  PAD_TRANSFORM,
  strokeMessage,
  strokeShift,
  type HanziData,
  type StrokeStatus,
} from "@/lib/hanzi";
import { useHotkeys, type Hotkey } from "@/lib/hotkeys";
import type { Pt } from "@/lib/matcher";
import { useReview } from "@/lib/review";
import { playSfx } from "@/lib/sfx";
import { meaningOf, poolOf, type Band, type TocflChar, type TocflData } from "@/lib/tocfl";
import { now, since } from "@/lib/track";
import { useFit } from "@/lib/useFit";
import { PlayButton } from "@/components/PlayButton";
import { FxFrame, StatusPill, type FxStatus } from "@/components/quiz/Feedback";
import { ActionBar } from "@/components/shell/ActionBar";
import { Kbd } from "@/components/shell/Kbd";
import { Pad } from "@/components/writing/Pad";
import { Word } from "./Word";

/** Misses on one stroke before the app shows it. */
const SHOW_AFTER = 3;

/** The first attempt at each stroke: its status, the misses before it was right, and the stroke drawn instead. */
type StrokeLog = { status: StrokeStatus; misses: number; hint: string | null; drawnAs?: number };

export function WriteQuiz({
  data,
  target,
  chips,
  modeKeys,
  ready,
}: {
  data: TocflData;
  target: { band: Band; chosen: boolean };
  chips: React.ReactNode;
  modeKeys: Hotkey[];
  ready: boolean;
}) {
  const focus = useFocus();
  const learnParam = useSearchParams().get("learn") === "1";
  const [trace, setTrace] = useState(learnParam);
  useEffect(() => setTrace(learnParam), [learnParam]);
  // Only characters with stroke data: 5 characters of the list have none.
  const pool = useMemo(() => poolOf(data, target.band).filter((c) => c.strokes > 0), [data, target.band]);
  const byChar = useMemo(() => new Map(pool.map((c) => [c.char, c])), [pool]);
  const focused = useMemo(() => focus.chars.filter((c) => byChar.has(c)), [focus.chars, byChar]);
  const { review, ready: memoryReady } = useReview("tocfl", "write", { order: "pool" });
  const PAD = useFit(220, 440, 0.42, 0.88);

  const [c, setC] = useState<TocflChar | null>(null);
  const [glyph, setGlyph] = useState<HanziData | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState(0); // strokes written right
  const [ink, setInk] = useState<Pt[][]>([]); // the stroke being judged, or the last wrong one
  const [miss, setMiss] = useState<string>("");
  const [showNext, setShowNext] = useState(false);
  const [fx, setFx] = useState<FxStatus>("writing");
  const [fxKey, setFxKey] = useState(0);
  const [finished, setFinished] = useState<null | { good: boolean; right: number }>(null);
  const [score, setScore] = useState({ n: 0, ok: 0, streak: 0 });
  const card = useRef({ shown: 0, ms: undefined as number | undefined, help: false, replays: 0, misses: 0 });
  const log = useRef<StrokeLog[]>([]);
  const shifts = useRef<Pt[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const strokes = useMemo(() => (glyph ? centerlines(glyph) : []), [glyph]);

  const next = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    const ids = focused.length ? focused : pool.map((x) => x.char);
    // With a focus, some cards come from the rest of the level, so a few weak characters do not loop (lib/review.ts).
    const id = review().next(ids, focused.length ? pool.map((x) => x.char) : []);
    const ch = id ? byChar.get(id) : undefined;
    if (!ch) return;
    setC(ch);
    setGlyph(null);
    setDone(0);
    setInk([]);
    setMiss("");
    setShowNext(false);
    setFx("writing");
    setFinished(null);
    card.current = { shown: now(), ms: undefined, help: false, replays: 0, misses: 0 };
    log.current = [];
    shifts.current = [];
    fetch(hanziUrl(ch.char))
      .then((r) => (r.ok ? (r.json() as Promise<HanziData>) : Promise.reject(new Error(String(r.status)))))
      .then((g) => {
        setGlyph(g);
        setError("");
      })
      .catch(() => setError("The strokes of " + ch.char + " could not load. Press N for the next character."));
  }, [focused, pool, byChar, review]);

  useEffect(() => {
    if (ready && memoryReady) next();
  }, [ready, memoryReady, focused.join(","), pool.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const sound = (ch: TocflChar) => ttsUrl(ch.word ?? ch.char);

  /** Save the character: one char_write unit, and one char_stroke unit per stroke with its first attempt. */
  const finish = useCallback(
    (complete: boolean) => {
      if (!c || !glyph) return;
      const k = card.current;
      const firstRight = log.current.filter((s) => s.status === "ok" || s.status === "rough").length;
      // The strokes are right: every stroke right on its first attempt. The answer is right from memory when, in
      // addition, no hint was used and the character was not traced. As in Dictation, the unit keeps the first ("ok")
      // and marks the second with help, so a traced copy counts for a learn step and never as known.
      const right = complete && k.misses === 0;
      const good = right && !k.help && !trace;
      const units: Unit[] = [
        {
          kind: "char_write",
          expected: c.char,
          actual: complete ? c.char : "∅",
          ok: right,
          help: k.help || trace,
          ctx: c.band,
          lex: c.level,
          extra: { strokes: strokes.length, misses: k.misses, stroke_order: c.stroke_order },
        },
        ...strokes.map((_, i): Unit => ({
          kind: "char_stroke",
          expected: c.char,
          actual: log.current[i]?.status ?? "∅",
          ok: log.current[i] ? log.current[i].status === "ok" || log.current[i].status === "rough" : false,
          pos: i,
          help: k.help || trace,
          extra: log.current[i]
            ? { misses: log.current[i].misses, hint: log.current[i].hint, drawn_as: log.current[i].drawnAs }
            : undefined,
        })),
      ];
      api.event({
        area: "tocfl",
        mode: "write",
        item: c.char,
        ok: good,
        first_try: good,
        score: strokes.length ? Math.round((100 * firstRight) / strokes.length) : 0,
        ms: k.ms ?? since(k.shown),
        tries: 1,
        help: k.help,
        replays: k.replays,
        units,
        details: {
          learn: trace || undefined,
          skipped: !complete || undefined,
          target: target.band,
          zhuyin: c.zhuyin,
          focus: focus.active ? focus.label : undefined,
        },
      });
      // Traced: a copy moves the character on in this session, but it is not a test.
      review().answer(c.char, trace ? complete && k.misses === 0 : good, !trace, complete && k.help && k.misses === 0);
      setScore((s) => ({ n: s.n + 1, ok: s.ok + (good ? 1 : 0), streak: good ? s.streak + 1 : 0 }));
      setFinished({ good, right: firstRight });
    },
    [c, glyph, strokes, trace, target.band, focus, review],
  );

  const onStrokes = (all: Pt[][]) => {
    if (!c || !glyph || finished) return;
    const drawn = all[all.length - 1];
    if (!drawn) return;
    const k = card.current;
    const n = shifts.current.length;
    const shift: Pt = n
      ? [shifts.current.reduce((s, p) => s + p[0], 0) / n, shifts.current.reduce((s, p) => s + p[1], 0) / n]
      : [0, 0];
    const r = checkStroke(drawn, strokes, done, shift);
    // The first attempt at a stroke is what the stats keep; later attempts only add to its misses.
    const entry = log.current[done] ?? { status: r.status, misses: 0, hint: r.hint, drawnAs: r.drawnAs };
    log.current[done] = entry;
    if (r.accepted) {
      shifts.current.push(strokeShift(drawn, strokes[done]));
      const nowDone = done + 1;
      setDone(nowDone);
      setInk([]);
      setMiss(r.status === "rough" ? strokeMessage(r, done + 1) : "");
      setShowNext(false);
      setFx("writing");
      if (nowDone === strokes.length) {
        k.ms = since(k.shown);
        setFx("right");
        setFxKey((x) => x + 1);
        playSfx("right");
        playAudio(sound(c));
        finish(true);
      }
      return;
    }
    const missed = { ...entry, misses: entry.misses + 1 };
    log.current[done] = missed;
    k.misses += 1;
    setInk([drawn]);
    setMiss(strokeMessage(r, done + 1));
    setFx("wrong");
    setFxKey((x) => x + 1);
    playSfx("wrong");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setInk([]), 900);
    if (missed.misses >= SHOW_AFTER) {
      k.help = true;
      setShowNext(true);
    }
  };

  const hint = () => {
    if (!c || finished) return;
    card.current.help = true;
    setShowNext(true);
  };
  const hear = () => {
    if (!c) return;
    if (!finished) card.current.replays += 1;
    playAudio(sound(c));
  };
  const skip = () => {
    if (c && glyph && !finished && (done > 0 || card.current.misses > 0)) finish(false);
    next();
  };

  useHotkeys("tocfl-write", [
    { keys: ["Space"], label: "Hear it", run: hear, when: !!c },
    { keys: ["KeyH"], label: "Show the next stroke", run: hint, when: !!c && !finished && !!glyph },
    { keys: ["KeyT"], label: trace ? "Write from memory" : "Trace", run: () => setTrace((t) => !t), when: !finished },
    { keys: ["KeyN"], label: "Skip", run: skip, when: !!c && !finished },
    { keys: ["Enter", "KeyN"], label: "Next", run: next, when: !!finished },
    ...modeKeys,
  ]);

  const outline = (from: number, to: number, fill: string, opacity = 1) =>
    glyph ? (
      <g transform={PAD_TRANSFORM}>
        {glyph.s.slice(from, to).map((d, i) => (
          <path key={from + i} d={d} fill={fill} opacity={opacity} />
        ))}
      </g>
    ) : null;
  const guide = (
    <>
      {trace && !finished && outline(0, strokes.length, "var(--muted)", 0.22)}
      {outline(0, done, finished && !finished.good ? "var(--rough)" : "var(--ink)")}
      {showNext && !finished && <g className="animate-pulse">{outline(done, done + 1, "var(--accent)", 0.75)}</g>}
    </>
  );

  const prompt = c ? (
    <div className="flex flex-col items-center gap-1 text-center">
      <div className="text-lg md:text-xl font-medium">{meaningOf(c)}</div>
      {c.word && (
        <div lang="zh-TW" className="cjk text-3xl md:text-4xl">
          <Word c={c} blank={!finished} />
        </div>
      )}
      <div lang="zh-TW" className="text-accent text-xl tracking-wider">
        {c.zhuyin}
      </div>
    </div>
  ) : null;

  return (
    <div className="flex flex-1 flex-col gap-4">
      <div className="chips flex gap-2 items-center flex-wrap">
        {chips}
        <button className="chip" data-active={trace} onClick={() => setTrace((t) => !t)} title="Trace (T)">
          Trace
        </button>
        <FocusChip focus={focus} empty={focus.chars.length > 0 && !focused.length} />
        <div className="ml-auto text-sm text-muted">
          <b className="text-ink">{score.streak}</b> streak · {score.n ? Math.round((100 * score.ok) / score.n) : 0}% of{" "}
          {score.n}
        </div>
      </div>
      {error && <div className="card p-3 text-sm text-bad">{error}</div>}
      {c && (
        <div
          className={
            "card stage border-2 p-5 md:p-6 flex flex-1 flex-col items-center justify-center gap-3 transition-colors duration-300 " +
            (finished
              ? finished.good
                ? "border-ok bg-ok/5"
                : "border-rough/60"
              : fx === "wrong"
                ? "border-bad/60"
                : "border-line")
          }
        >
          <div className="flex items-center gap-4">
            <PlayButton src={sound(c)} title="Hear it (Space)" />
            <StatusPill
              status={fx}
              label={
                finished
                  ? finished.good
                    ? "Correct!"
                    : "Written, with help or misses"
                  : fx === "wrong"
                    ? "Not quite, write that stroke again"
                    : trace
                      ? "Trace it, stroke by stroke"
                      : "Write the character"
              }
            />
          </div>
          {prompt}
          <FxFrame status={fx} attempt={fxKey} round={false}>
            <Pad
              size={PAD}
              strokes={ink}
              onChange={onStrokes}
              disabled={!!finished || !glyph}
              guide={guide}
              state={finished ? (finished.good ? "ok" : "nearly") : fx === "wrong" ? "bad" : null}
              inkWidth={11}
            />
          </FxFrame>
          <div className="min-h-10 max-w-xl text-center text-sm">
            {finished ? (
              <span className={finished.good ? "text-ok" : "text-rough"}>
                <span lang="zh-TW" className="cjk text-xl font-semibold">
                  {c.char}
                </span>{" "}
                · {finished.right} of {strokes.length} strokes right on the first attempt
                {card.current.help ? " · the hint was used" : ""}
              </span>
            ) : miss ? (
              <span className={fx === "wrong" ? "text-bad" : "text-rough"}>{miss}</span>
            ) : (
              <span className="text-muted">
                Stroke {done + 1} of {strokes.length || "…"}. Each stroke checks itself when you lift the pen.
              </span>
            )}
            {c.stroke_order === "cn" && (
              <span className="block text-xs text-muted">
                Stroke order from the mainland standard: Taiwan writes some characters differently.
              </span>
            )}
          </div>
          <ActionBar tone={finished ? (finished.good ? "ok" : "close") : fx === "wrong" ? "bad" : null}>
            {finished ? (
              <button className="btn ab-primary" onClick={next}>
                Next <Kbd>Enter</Kbd>
              </button>
            ) : (
              <>
                <button className="btn" onClick={hint} disabled={!glyph}>
                  Show the next stroke <Kbd>H</Kbd>
                </button>
                <button className="btn text-muted" onClick={skip}>
                  Skip <Kbd>N</Kbd>
                </button>
              </>
            )}
          </ActionBar>
        </div>
      )}
    </div>
  );
}
