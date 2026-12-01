// TOCFL characters (beta): the TBCL list (public/data/tocfl.json, built by backend/tools/build_tocfl.py), by CEFR level.
// The learner picks a level in Settings. Every card and every wrong choice comes from that level and the levels below
// it (backend/app/tocfl.py has the same rule), so a learner who aims at A2 never sees a C1 character.
export const BANDS = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;
export type Band = (typeof BANDS)[number];
export type TocflMode = "read" | "write";
export const MODES: TocflMode[] = ["read", "write"];

export type TocflChar = {
  char: string;
  /** The TBCL level (1 to 7; 2* is the extended part of level 2). */
  level: string;
  band: Band;
  zhuyin: string;
  /** null when the character has no meaning alone (葡 of 葡萄): the exercises then show its word. */
  english: string | null;
  word: string | null;
  word_zhuyin: string | null;
  word_english: string | null;
  /** Characters with the same sound, or close: the wrong choices of the writing mode. */
  sound_alikes: string[];
};
export type TocflData = { about: string; bands: { band: Band; levels: string[] }[]; chars: TocflChar[] };

export const isBand = (v: unknown): v is Band => (BANDS as readonly string[]).includes(v as string);

export const bandsUpTo = (target: Band): Band[] => BANDS.slice(0, BANDS.indexOf(target) + 1);

/** The characters of the target level and every level below it, in the order of the list (TBCL level, then frequency). */
export function poolOf(data: TocflData, target: Band): TocflChar[] {
  const open = new Set<string>(bandsUpTo(target));
  return data.chars.filter((c) => open.has(c.band));
}

/** The meaning the reading mode asks for: the character's, or its word's when it has none alone. */
export const meaningOf = (c: TocflChar) => c.english ?? c.word_english ?? "";

/** Reading mode shows the word when the character has no meaning alone. */
export const readsAsWord = (c: TocflChar) => !c.english && !!c.word;

function shuffle<T>(a: T[], rnd: () => number): T[] {
  const b = [...a];
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
}

/** 4 choices of meaning: the character and 3 others of the pool, the same level first. No two choices share a meaning. */
export function readChoices(c: TocflChar, pool: TocflChar[], rnd = Math.random): TocflChar[] {
  const out = [c];
  const seen = new Set([meaningOf(c).toLowerCase()]);
  const others = shuffle(
    pool.filter((x) => x.char !== c.char && meaningOf(x)),
    rnd,
  );
  for (const x of [...others.filter((x) => x.band === c.band), ...others]) {
    if (out.length >= 4) break;
    const m = meaningOf(x).toLowerCase();
    if (seen.has(m) || out.includes(x)) continue;
    out.push(x);
    seen.add(m);
  }
  return shuffle(out, rnd);
}

/**
 * 4 characters to pick from by sound, as on a Bopomofo keyboard: the character and its sound-alikes of the pool, then
 * characters of the pool with the same initial, then any of the pool. The data leaves out sound-alikes that make a real
 * word in its place (台 for 臺 in 臺灣), so there is one right answer.
 */
export function writeChoices(c: TocflChar, pool: TocflChar[], rnd = Math.random): TocflChar[] {
  const byChar = new Map(pool.map((x) => [x.char, x]));
  const out = [c];
  const add = (x: TocflChar | undefined) => {
    if (x && out.length < 4 && !out.some((o) => o.char === x.char)) out.push(x);
  };
  for (const a of c.sound_alikes) add(byChar.get(a));
  const initial = c.zhuyin.replace("˙", "")[0];
  const others = shuffle(
    pool.filter((x) => x.char !== c.char),
    rnd,
  );
  for (const x of others) if (x.zhuyin.replace("˙", "")[0] === initial) add(x);
  for (const x of others) add(x);
  return shuffle(out, rnd);
}
