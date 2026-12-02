import { type RuleStat } from "./content";
import { type Levels } from "./levels";

export type Summary = {
  areas: Record<string, { total: number; ok: number; week: number }>;
  symbols: Record<string, { n: number; err: number }>;
  symbols_by_area: Record<string, Record<string, { n: number; err: number }>>;
  tones: Record<string, { n: number; err: number }>;
  sentences: number;
  day_streak: number;
  attempts: number;
};

/** One part of an answer: what was expected and what the learner actually produced. */
export type Unit = {
  kind:
    | "tone"
    | "initial"
    | "final"
    | "symbol"
    | "syllable"
    | "stroke"
    | "order"
    | "sandhi"
    | "number"
    | "char"
    | "char_read"
    | "char_type"
    | "char_write"
    | "char_stroke";
  expected: string | number;
  actual?: string | number | null;
  ok?: boolean | null;
  pos?: number;
  try_n?: number;
  help?: boolean;
  ctx?: string;
  lex?: string | number;
  source?: string;
  uncertain?: boolean;
  extra?: Record<string, unknown>;
};

export type PracticeEvent = {
  area:
    "reading" | "recognize" | "listening" | "dictation" | "writing" | "speaking" | "numbers" | "characters" | "tocfl";
  mode?: string;
  item: string;
  ok: boolean;
  first_try?: boolean;
  score?: number;
  ms?: number;
  tries?: number;
  help?: boolean;
  replays?: number;
  units: Unit[];
  details?: Record<string, unknown>;
};

export type Challenge = {
  id: string;
  area: string;
  title: string;
  why: string;
  target: number;
  progress: number;
  done: boolean;
  href: string;
};

export type ItemStat = {
  area: string;
  kind: string;
  expected: string;
  n: number;
  ok: number;
  acc: number | null;
  post: number;
  recent: number | null;
  before: number | null;
  recent_n: number;
  last: string;
  top: [string, number][];
};

export type WeakItem = ItemStat & { label: string; verb: string; href: string };

export type Rec = { value: number; day: string } | null;

export type Totals = {
  cards: number;
  ok: number;
  acc: number | null;
  minutes: number;
  days: number;
  ms: number | null;
};

export type RecentEvent = {
  id: number;
  ts: number;
  area: string;
  mode: string | null;
  item: string;
  ok: number;
  score: number | null;
  ms: number | null;
  tries: number | null;
  help: number;
  replays: number | null;
  units: {
    kind: string;
    expected: string;
    actual: string | null;
    ok: number | null;
    pos: number;
    try_n: number;
    help: number;
    ctx: string | null;
  }[];
};

export type Stats = {
  range: { days: number | null; since: string; area: string | null };
  /** Numbers by ear (listen) and spoken (speak), first tries only. */
  numbers: NumberStats;
  /** Traditional characters read for meaning, first tries only. */
  characters: CharStats;
  /** TOCFL characters (beta), read for meaning and picked by sound, first tries only. */
  tocfl?: TocflStats;
  overview: Totals & { prev?: Totals };
  daily: {
    day: string;
    cards: number;
    ok: number;
    minutes: number;
    acc: number | null;
    ms: number | null;
    areas: Record<string, [number, number]>;
  }[];
  areas: Record<
    string,
    {
      n: number;
      ok: number;
      acc: number | null;
      first_try: number | null;
      help: number | null;
      tries: number;
      ms: number | null;
      replays: number;
      score: number | null;
      modes: Record<string, number>;
    }
  >;
  confusion: { area: string; kind: string; expected: string; actual: string; n: number }[];
  expected: { area: string; kind: string; expected: string; n: number; ok: number }[];
  items: ItemStat[];
  tone_ctx: Record<"prev" | "next" | "sandhi" | "source" | "position", { k: string[]; n: number; ok: number }[]> & {
    uncertain: number;
    n: number;
  };
  strokes: {
    sym: string;
    n: number;
    status: Record<string, number>;
    by_stroke: Record<string, Record<string, number>>;
    order_n: number;
    order_err: number;
    clean: number | null;
  }[];
  hours: { hour: number; n: number; ok: number }[];
  sessions: { start: number; end: number; cards: number; ok: number; areas: Record<string, number> }[];
  recent: RecentEvent[];
  records: Record<string, Rec>;
  challenges: Challenge[];
  weak: WeakItem[];
  calendar: { day: string; minutes: number }[];
  levels: Levels;
  rules: RuleStat[];
  /** Sound pairs the speech model mixes up for this learner, as the learner confirmed by typing the Pinyin. */
  mic_pairs: MicPair[];
  /** The deep check of missed speaking answers. corrected: false misses fixed in apply mode; top_pairs: the pairs fixed most. */
  deep_check?: {
    mode: "off" | "shadow" | "apply";
    checked: number;
    false_miss: number;
    corrected: number;
    applied: number;
    top_pairs: { kind: string; expected: string; heard: string; n: number }[];
  };
};

export type MicPair = { area: string; kind: string; expected: string; heard: string; n: number; confirmed: boolean };

export type NumberStats = {
  modes: Record<string, { n: number; ok: number; acc: number | null; ms: number | null }>;
  bands: { mode: string; band: string; n: number; ok: number; acc: number | null }[];
  errors: { mode: string; error: string; n: number }[];
  error_names: Record<string, string>;
  mixups: { expected: string; picked: string; error: string; n: number }[];
  chars: { char: string; n: number; ok: number; acc: number | null }[];
  missed: { mode: string; number: string; n: number; ok: number }[];
};

export type CharStats = {
  /** deck: the course words; sentence: words of the learner's sentences. */
  sources: Record<string, { n: number; ok: number; acc: number | null; ms: number | null }>;
  words: { text: string; english: string | null; n: number; ok: number; acc: number | null }[];
  mixups: { expected: string; picked: string; lookalike: boolean; n: number }[];
  never: string[];
};

/** Per TOCFL mode: answers and accuracy in the range, and characters seen (tested) and known (★★★) over all time. */
export type TocflModeStats = { n: number; acc: number | null; seen: number; known: number };

export type TocflStats = {
  /** The level the learner aims at (A1 until one is picked in Settings), and whether one was picked. */
  target: string;
  chosen: boolean;
  bands: {
    band: string;
    chars: number;
    in_target: boolean;
    read: TocflModeStats;
    type: TocflModeStats;
    write: TocflModeStats;
  }[];
  weak: {
    mode: "read" | "type" | "write";
    char: string;
    band: string | null;
    english: string | null;
    n: number;
    ok: number;
    acc: number | null;
  }[];
  mixups: { mode: "read" | "type"; expected: string; picked: string; same_sound: boolean; n: number }[];
  /** Handwriting: the characters with the most stroke errors (kinds: order, reversed, wrong), first attempts only. */
  strokes: { char: string; strokes: number; errors: number; kinds: Record<string, number> }[];
  stroke_kinds: Record<string, number>;
};
