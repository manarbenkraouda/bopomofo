"use client";
// TOCFL (beta): the characters of the learner's TOCFL level and below (lib/tocfl.ts), in two modes.
// Read: see a character and pick its meaning among 4. Write: see its meaning, Bopomofo, and word, and pick the character
// among 4 that sound the same or close, as on a Bopomofo keyboard (the TOCFL writing test is typed).
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ttsUrl } from "@/lib/api";
import { firstTry, firstTryResult } from "@/lib/attempts";
import { playAudio } from "@/lib/audio";
import { FocusChip, useFocus } from "@/lib/focus";
import { ANSWER_KEYS, ANSWER_LETTERS, cycleKeys, useHotkeys, type Hotkey } from "@/lib/hotkeys";
import { useLevels } from "@/lib/levels";
import { useReview } from "@/lib/review";
import { playSfx } from "@/lib/sfx";
import {
  isBand,
  meaningOf,
  MODES,
  poolOf,
  readChoices,
  readsAsWord,
  writeChoices,
  type Band,
  type TocflChar,
  type TocflData,
  type TocflMode,
} from "@/lib/tocfl";
import { now, since } from "@/lib/track";
import { PlayButton } from "@/components/PlayButton";
import { Burst, fxClass, StatusPill } from "@/components/quiz/Feedback";
import { ActionBar } from "@/components/shell/ActionBar";
import { Kbd } from "@/components/shell/Kbd";

const MODE_LABEL: Record<TocflMode, string> = { read: "Read", write: "Write" };
const toneless = (z: string) => z.replace(/[ˊˇˋ˙]/g, "");

type Q = { c: TocflChar; options: TocflChar[] };

export function Tocfl() {
  const modeParam = useSearchParams().get("mode");
  const [mode, setMode] = useState<TocflMode>(modeParam === "write" ? "write" : "read");
  useEffect(() => {
    if (modeParam === "read" || modeParam === "write") setMode(modeParam);
  }, [modeParam]);
  // Only the modes of the learner's level: a locked mode (also from a link) falls back to the first open one.
  const { open, known } = useLevels();
  const modes = MODES.filter((m) => open("tocfl/" + m));
  useEffect(() => {
    if (known && modes.length && !modes.includes(mode)) setMode(modes[0]);
  }, [known, modes.join(","), mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const [data, setData] = useState<TocflData | null>(null);
  const [target, setTarget] = useState<{ band: Band; chosen: boolean } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let stop = false;
    fetch("/data/tocfl.json")
      .then((r) => r.json() as Promise<TocflData>)
      .then((d) => !stop && setData(d))
      .catch(() => !stop && setError("The TOCFL characters could not load. Please try again in a moment."));
    api
      .me()
      .then(
        (m) => !stop && setTarget({ band: isBand(m.tocfl_level) ? m.tocfl_level : "A1", chosen: !!m.tocfl_level_set }),
      )
      .catch(() => !stop && setTarget({ band: "A1", chosen: false }));
    return () => {
      stop = true;
    };
  }, []);

  const chips = (
    <>
      {modes.length > 1 &&
        modes.map((m) => (
          <button key={m} className="chip" data-active={mode === m} onClick={() => setMode(m)}>
            {MODE_LABEL[m]}
          </button>
        ))}
      <span className="chip !border-accent text-accent">Beta</span>
      {target && data && (
        <Link href="/settings#tocfl" className="chip" title="Change your TOCFL level in Settings">
          Level {target.band} · {poolOf(data, target.band).length} characters
        </Link>
      )}
    </>
  );
  const keys = cycleKeys("Mode", modes.length ? modes : MODES, mode, setMode, modes.length > 1);
  if (error) return <div className="card p-3 text-sm text-bad">{error}</div>;
  if (!data || !target) return null;
  // One quiz per mode: each mode has its own card order and its own memory of past tests.
  return <Quiz key={mode} mode={mode} data={data} target={target} chips={chips} modeKeys={keys} ready={known} />;
}

function Quiz({
  mode,
  data,
  target,
  chips,
  modeKeys,
  ready,
}: {
  mode: TocflMode;
  data: TocflData;
  target: { band: Band; chosen: boolean };
  chips: React.ReactNode;
  modeKeys: Hotkey[];
  ready: boolean;
}) {
  const focus = useFocus();
  const pool = useMemo(() => poolOf(data, target.band), [data, target.band]);
  const byChar = useMemo(() => new Map(pool.map((c) => [c.char, c])), [pool]);
  // A focus (a coach step, a Train link) keeps only characters of the learner's level: a lower target drops the others.
  const focused = useMemo(() => focus.chars.filter((c) => byChar.has(c)), [focus.chars, byChar]);
  // New characters come in the order of the list: the lowest TBCL level first, then the most frequent.
  const { review, ready: memoryReady } = useReview("tocfl", mode, { order: "pool" });
  const [q, setQ] = useState<Q | null>(null);
  const [picked, setPicked] = useState<TocflChar | null>(null);
  const [misses, setMisses] = useState<string[]>([]);
  const [helped, setHelped] = useState(false);
  const [score, setScore] = useState({ n: 0, ok: 0, streak: 0 });
  const advance = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shownAt = useRef(0);
  const replays = useRef(0);
  const help = useRef(false);
  const attempt = useRef({ cardId: "", tries: 0 });

  const next = useCallback(() => {
    if (advance.current) clearTimeout(advance.current);
    const ids = focused.length ? focused : pool.map((c) => c.char);
    // With a focus, some cards come from the rest of the level, so a few weak characters do not loop (lib/review.ts).
    const id = review().next(ids, focused.length ? pool.map((c) => c.char) : []);
    const c = id ? byChar.get(id) : undefined;
    if (!c) return;
    setQ({ c, options: mode === "read" ? readChoices(c, pool) : writeChoices(c, pool) });
    setPicked(null);
    setMisses([]);
    setHelped(false);
    attempt.current = { cardId: crypto.randomUUID(), tries: 0 };
    shownAt.current = now();
    replays.current = 0;
    help.current = false;
  }, [focused, pool, byChar, review, mode]);

  useEffect(() => {
    if (ready && memoryReady) next();
  }, [ready, memoryReady, focused.join(","), pool.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(
    () => () => {
      if (advance.current) clearTimeout(advance.current);
    },
    [],
  );

  const sound = (c: TocflChar) => ttsUrl(c.word ?? c.char);

  const choose = useCallback(
    (o: TocflChar) => {
      if (!q || picked !== null || misses.includes(o.char)) return;
      const cur = attempt.current;
      const ok = o.char === q.c.char;
      const helpedNow = help.current;
      const good = firstTry(ok, helpedNow, cur.tries);
      const counted = firstTryResult(ok, helpedNow, cur.tries);
      if (counted !== null) {
        setPicked(o);
        setScore((s) => ({ n: s.n + 1, ok: s.ok + (counted ? 1 : 0), streak: counted ? s.streak + 1 : 0 }));
        review().answer(q.c.char, counted, true, ok && helpedNow);
      } else setMisses((m) => [...m, o.char]);
      // Save the character picked: the stats show which characters are taken for others, and in writing whether the
      // wrong one sounds the same (a homophone) or not.
      api.event({
        area: "tocfl",
        mode,
        item: q.c.char,
        ok,
        first_try: good,
        tries: cur.tries + 1,
        ms: since(shownAt.current),
        help: helpedNow,
        replays: replays.current,
        units: [
          {
            kind: mode === "read" ? "char_read" : "char_write",
            expected: q.c.char,
            actual: o.char,
            ok,
            help: helpedNow,
            try_n: cur.tries,
            ctx: q.c.band,
            lex: q.c.level,
            extra: {
              picked: mode === "read" ? meaningOf(o) : o.zhuyin,
              same_sound: toneless(o.zhuyin) === toneless(q.c.zhuyin),
              shown: mode === "read" && readsAsWord(q.c) ? q.c.word : q.c.char,
            },
          },
        ],
        details: {
          attempt_card: cur.cardId,
          options: q.options.map((x) => x.char),
          zhuyin: q.c.zhuyin,
          target: target.band,
          focus: focus.active ? focus.label : undefined,
        },
      });
      cur.tries += 1;
      playSfx(ok ? "right" : "wrong");
      if (counted !== null) playAudio(sound(q.c));
      // A right answer moves on by itself; a wrong one waits, so the learner can compare the characters.
      if (ok) advance.current = setTimeout(next, 1800);
    },
    [q, picked, misses, next, focus, mode, target.band, review],
  );

  // Reading: the hint shows the Bopomofo, plays the sound, and shows a word; before the answer, it counts as help.
  // Writing already shows the Bopomofo, so hearing it gives nothing away.
  const hint = () => {
    if (!q) return;
    if (picked === null && mode === "read") {
      replays.current += 1;
      help.current = true;
      setHelped(true);
    } else if (advance.current) clearTimeout(advance.current);
    playAudio(sound(q.c));
  };

  const hintLabel = mode === "write" || picked || helped ? "Hear it" : "Show a hint";
  useHotkeys("tocfl", [
    ...ANSWER_KEYS.map((keys, i) => ({
      keys,
      label: "Answer " + (i + 1),
      run: () => q && choose(q.options[i]),
      when: !!q && picked === null && i < q.options.length,
      bar: false,
    })),
    { keys: [], label: "Answer", show: ["1-4", "/", "A S D F"], when: !!q && picked === null },
    { keys: ["Space"], label: hintLabel, run: hint, when: !!q },
    { keys: ["Enter", "KeyN"], label: "Next", run: next, when: picked !== null },
    ...modeKeys,
  ]);

  const right = q !== null && picked?.char === q.c.char;
  const done = picked !== null;
  return (
    <div className="flex flex-1 flex-col gap-4">
      <div className="chips flex gap-2 items-center flex-wrap">
        {chips}
        <FocusChip focus={focus} empty={focus.chars.length > 0 && !focused.length} />
        <div className="ml-auto text-sm text-muted">
          <b className="text-ink">{score.streak}</b> streak · {score.n ? Math.round((100 * score.ok) / score.n) : 0}% of{" "}
          {score.n}
        </div>
      </div>
      {!target.chosen && (
        <div className="card p-3 text-sm text-muted">
          You practice the A1 characters. To aim at another TOCFL level,{" "}
          <Link className="text-accent underline" href="/settings#tocfl">
            pick it in Settings
          </Link>
          .
        </div>
      )}
      {q && (
        <div
          className={
            "card stage border-2 p-6 md:p-8 flex flex-1 flex-col items-center justify-center gap-6 md:gap-7 transition-colors duration-300 " +
            (!done ? "border-line" : right ? "border-ok bg-ok/5" : "border-bad/60 bg-bad/5")
          }
        >
          <StatusPill
            status={!done ? "listening" : right ? "right" : "wrong"}
            label={
              !done
                ? mode === "read"
                  ? readsAsWord(q.c)
                    ? "What does the word mean?"
                    : "What does it mean?"
                  : "Which character is it?"
                : right
                  ? "Correct!"
                  : "Not quite"
            }
          />
          {mode === "read" ? (
            <ReadPrompt c={q.c} done={done} helped={helped} right={right} />
          ) : (
            <WritePrompt c={q.c} done={done} right={right} />
          )}
          {done && <PlayButton src={sound(q.c)} title="Play again (Space)" />}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 md:gap-4 w-full max-w-3xl">
            {q.options.map((o, i) => {
              const isRight = done && o.char === q.c.char;
              const isWrong = misses.includes(o.char) || (picked?.char === o.char && !isRight);
              return (
                <button
                  key={o.char}
                  onClick={() => choose(o)}
                  disabled={done || misses.includes(o.char)}
                  className={
                    "tile relative rounded-2xl border-2 pl-20 pr-4 py-4 text-left transition " +
                    (picked?.char === o.char ? fxClass(isRight ? "right" : "wrong") : "") +
                    " " +
                    (isRight
                      ? "border-ok bg-ok/10"
                      : isWrong
                        ? "border-bad bg-bad/10"
                        : done
                          ? "border-line bg-card opacity-60"
                          : "border-line bg-card hover:border-accent hover:-translate-y-0.5")
                  }
                >
                  {isRight && picked?.char === o.char && <Burst count={12} distance={90} />}
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 flex gap-1">
                    <Kbd>{i + 1}</Kbd>
                    <Kbd>{ANSWER_LETTERS[i]}</Kbd>
                  </span>
                  {mode === "read" ? (
                    <div className="text-lg md:text-xl font-medium">{meaningOf(o)}</div>
                  ) : (
                    <div lang="zh-TW" className="cjk text-4xl md:text-5xl leading-tight">
                      {o.char}
                    </div>
                  )}
                  {/* After the answer, each choice shows what it is, so the learner can compare. */}
                  {done && (
                    <div lang="zh-TW" className="cjk text-sm text-muted mt-0.5">
                      {mode === "read" ? o.char + " · " + o.zhuyin : o.zhuyin + " · " + meaningOf(o)}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
          {!done && misses.length > 0 && (
            <p role="status" className="text-bad">
              Not quite. Try again.
            </p>
          )}
          {!done && (
            <div className="flex flex-col items-center gap-1">
              <button className="btn" onClick={hint}>
                {hintLabel} <Kbd className="max-md:!hidden">Space</Kbd>
              </button>
              {mode === "read" && (
                <div className="text-xs text-muted">
                  {helped
                    ? "Hint used: this one counts as help."
                    : "The hint shows the Bopomofo and a word, and plays the sound."}
                </div>
              )}
            </div>
          )}
          {done && (
            <div className="text-sm text-muted text-center max-md:hidden">
              TOCFL {q.c.band} · TBCL level {q.c.level} · <Kbd>Enter</Kbd> next
            </div>
          )}
          {done && (
            <ActionBar
              mobileOnly
              tone={right ? "ok" : "bad"}
              title={right ? "Correct!" : "Not quite"}
              detail={<span className="cjk text-xl">{q.c.char + " · " + q.c.zhuyin + " · " + meaningOf(q.c)}</span>}
            >
              <button
                className={
                  "btn ab-primary " + (right ? "!bg-ok !border-ok !text-white" : "!bg-bad !border-bad !text-white")
                }
                onClick={next}
              >
                Continue
              </button>
            </ActionBar>
          )}
        </div>
      )}
    </div>
  );
}

/** The word of a character, with the character marked: 葡萄 with 萄 in the accent color. */
function Word({ c, blank = false }: { c: TocflChar; blank?: boolean }) {
  const word = c.word ?? c.char;
  const at = word.indexOf(c.char);
  return (
    <>
      {word.slice(0, at)}
      <span className={blank ? "text-muted" : "text-accent"}>{blank ? "＿" : c.char}</span>
      {word.slice(at + 1)}
    </>
  );
}

function ReadPrompt({ c, done, helped, right }: { c: TocflChar; done: boolean; helped: boolean; right: boolean }) {
  const asWord = readsAsWord(c);
  const big = asWord && (c.word?.length ?? 1) > 2 ? "text-[clamp(56px,12vw,120px)]" : "text-[clamp(80px,18vh,180px)]";
  return (
    <div className="flex flex-col items-center gap-2 text-center">
      <div
        lang="zh-TW"
        className={"cjk font-semibold leading-none select-none " + big + (right ? " text-ok" : "")}
        aria-label={"Character: " + c.char}
      >
        {asWord ? <Word c={c} /> : c.char}
      </div>
      <div lang="zh-TW" className="min-h-8 text-accent text-xl tracking-wider">
        {done || helped ? (asWord ? c.word_zhuyin : c.zhuyin) : ""}
      </div>
      {(done || helped) && c.word && !asWord && (
        <div lang="zh-TW" className="cjk text-muted">
          <Word c={c} /> · {c.word_zhuyin}
          {done && c.word_english ? " · " + c.word_english : ""}
        </div>
      )}
    </div>
  );
}

function WritePrompt({ c, done, right }: { c: TocflChar; done: boolean; right: boolean }) {
  return (
    <div className="flex flex-col items-center gap-2 text-center">
      <div
        lang="zh-TW"
        className={
          "cjk font-semibold leading-none select-none text-[clamp(56px,12vh,120px)]" + (right ? " text-ok" : "")
        }
      >
        {c.word ? <Word c={c} blank={!done} /> : done ? c.char : "＿"}
      </div>
      <div lang="zh-TW" className="text-accent text-2xl tracking-wider">
        {c.word ? c.word_zhuyin : c.zhuyin}
      </div>
      <div className="text-lg">{c.word ? c.word_english : c.english}</div>
      {c.word && c.english && <div className="text-sm text-muted">{"The character alone: " + c.english}</div>}
    </div>
  );
}
