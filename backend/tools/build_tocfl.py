r"""Build frontend/public/data/tocfl.json: the TBCL characters that the TOCFL tests, by CEFR level, with Bopomofo and meanings.

    .venv/bin/python tools/build_tocfl.py --tbcl DIR --cedict FILE --animcjk DIR --mmah FILE

--tbcl: a clone of https://github.com/ivankra/tocfl (the TBCL tables of the National Academy for Educational Research,
https://coct.naer.edu.tw/, as CSV: expanded/tbcl-chars.csv, expanded/tbcl.csv, and tbcl-cedict.csv for the meanings of
the words). --cedict: the CC-CEDICT file (cedict_1_0_ts_utf-8_mdbg.txt, https://www.mdbg.net/chinese/dictionary?page=cc-cedict).
A TBCL character with two written forms (台/臺, 裡/裏) is kept once, in the first form of the table.

--animcjk: a clone of https://github.com/parsimonhi/animCJK (graphicsZhHant.txt: Traditional characters in the Taiwan
stroke order and forms). --mmah: graphics.txt of https://github.com/skishore/makemeahanzi (the mainland stroke order).
Both are derived from Arphic fonts and are under the Arphic Public License (ARPHICPL.TXT, copied next to the files).
Each character gets frontend/public/data/hanzi/<code point in hex>.json: {"s": the outline of each stroke (SVG paths),
"m": the centerline of each stroke, in writing order}, in a 1024 box with y up and the baseline at 900, as in both
sources. animCJK comes first; a character it lacks takes Make Me a Hanzi, and tocfl.json marks it (stroke_order "cn"):
its stroke order or stroke count can differ from the Taiwan standard (阝 has 3 strokes in Taiwan, 2 on the mainland).

Since August 2021 the TOCFL score report maps each CEFR level to a TBCL level (TOCFL, "TOCFL 成績單新增 TBCL 對應欄位",
https://tocfl.edu.tw/assets/files/announcement/TOCFLandTBCL01.pdf, reading chart). BANDS below follows that chart:
A1 = TBCL 2+, A2 = 3+, B1 = 4, B2 = between 5 and 6, C1 = 6, C2 = 7. The starred TBCL levels (2*, 3*, 4*) are the
extended part of a level ("+" in the chart), so 4* sits above B1. TBCL levels 1 and 2 are below A1; a learner who
aims at A1 needs them, so A1 holds them too.

For each character the file keeps:
- zhuyin: the TBCL reading of the character as a word (Taiwan standard; the first one when TBCL gives two), else its
  reading in the example word, else the app's own text analysis (app.zhuyin). A neutral tone of the TBCL list (個 as a
  measure word: ge) is kept only when CC-CEDICT also has it; else the character alone is read with its full tone (個: ㄍㄜˋ).
- english: a short CC-CEDICT meaning of that reading, or null when the character has no meaning alone (葡 in 葡萄). A
  character with neither a meaning nor a word keeps its first CC-CEDICT sense, even a name (吳: surname Wu).
- word, word_zhuyin, word_english: the most frequent TBCL word of 2 to 4 characters with the character, at its level or
  below when one exists. The exercises show it as context. word_zhuyin comes from the TBCL pinyin of the word, split
  into the readings of its characters (銀行: ㄧㄣˊ ㄏㄤˊ, where the app's analysis says ㄒㄧㄥˊ); 一 and 不 keep their
  written tone, as everywhere in the app.
- sound_alikes: characters of the list with the same sound, then the same sound with another tone, then the same rhyme
  and tone, that do not make a real word in its place: the choices of the writing exercise, like the candidates of a
  Bopomofo keyboard.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import shutil
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from pypinyin import Style, pinyin  # noqa: E402
from pypinyin.contrib.tone_convert import to_normal, to_tone, to_tone3  # noqa: E402
from pypinyin.style.bopomofo import BopomofoConverter  # noqa: E402

from app import zhuyin  # noqa: E402

OUT = ROOT.parent / "frontend" / "public" / "data" / "tocfl.json"
HANZI = ROOT.parent / "frontend" / "public" / "data" / "hanzi"
BANDS = {
    "A1": ["1", "1*", "2", "2*"],
    "A2": ["3", "3*"],
    "B1": ["4"],
    "B2": ["4*", "5"],
    "C1": ["6"],
    "C2": ["7"],
}
BAND_OF = {lv: band for band, lvs in BANDS.items() for lv in lvs}
MAX_MEANING = 48
MAX_ALIKES = 8
# CC-CEDICT senses that are not a meaning a learner can pick: names, spelling notes, cross references.
SKIP_SENSE = re.compile(
    r"^(surname|variant of|old variant|archaic variant|japanese variant|used in|see |cl:|abbr\. for|also written|"
    r"also pr\.|taiwan pr\.|\(taiwan pr\.|erhua variant|\(old\)|\(archaic\)|radical in chinese|kangxi radical|"
    r"\(bound form\) see|\(dialect\)|\(onom\.)|.*(earthly branch|heavenly stem)",
    re.I,
)
CJK = re.compile(r"^[\u4e00-\u9fff]+$")
WRITTEN = {"一": "ㄧ", "不": "ㄅㄨˋ"}
# Particles that TBCL lists as grammar points, not as words: their reading alone is the particle.
PARTICLES = {"了": "le", "著": "zhe"}
conv = BopomofoConverter()


def to_zhuyin(py: str) -> str:
    """Tone-marked pinyin of one syllable to Bopomofo, with the neutral dot first as Taiwan writes it."""
    z = conv.to_bopomofo(py.strip().lower())
    return "˙" + z.replace("˙", "") if "˙" in z else z


def tone3(py: str) -> str:
    return to_tone3(py.strip().lower(), neutral_tone_with_five=True).replace("ü", "v")


def split_pinyin(word: str, py: str) -> list[str] | None:
    """The TBCL pinyin of a word ("yínháng") split into one tone-marked syllable per character, from the readings
    pypinyin knows for each character. A syllable without a tone mark is a neutral tone. None when nothing fits."""
    rest = re.sub(r"[\s'’·-]", "", py.split("/")[0].lower())
    if not word:
        return [] if not rest else None
    readings = set(pinyin(word[0], style=Style.TONE, heteronym=True)[0])
    for r in sorted(readings | {to_normal(x) for x in readings}, key=len, reverse=True):
        if rest.startswith(r):
            tail = split_pinyin(word[1:], rest[len(r) :])
            if tail is not None:
                return [r, *tail]
    return None


def word_zhuyin(word: str, py: str) -> list[str]:
    """The Bopomofo of each character of a TBCL word: from its TBCL pinyin, else from the app's text analysis."""
    parts = split_pinyin(word, py)
    out = [s["zhuyin"] for s in zhuyin.syllables_of(word)] if parts is None else [to_zhuyin(p) for p in parts]
    return [WRITTEN.get(c, z) for c, z in zip(word, out, strict=False)]


def load_cedict(path: Path) -> tuple[dict[str, list[tuple[str, list[str]]]], dict[str, tuple[str, list[str]]]]:
    """Single characters: [(pinyin tone3, senses)]. Words: the first entry of every traditional headword."""
    chars: dict[str, list[tuple[str, list[str]]]] = defaultdict(list)
    words: dict[str, tuple[str, list[str]]] = {}
    line_re = re.compile(r"^(\S+) (\S+) \[([^\]]+)\] /(.*)/$")
    for line in path.read_text(encoding="utf-8").splitlines():
        m = line_re.match(line)
        if not m:
            continue
        trad, _, py, senses = m.groups()
        words.setdefault(trad, (py.replace("u:", "v"), senses.split("/")))
        if len(trad) == 1:
            chars[trad].append((py.replace("u:", "v"), senses.split("/")))
    return chars, words


def clean_sense(s: str) -> str:
    s = s.split("<br>")[0]
    s = re.sub(r"\|[^\[\s,;)]*", "", s)  # 無|无 -> 無
    s = re.sub(r"\[[^\]]*\]", "", s)  # pinyin references: [wu2], [jídù]
    s = re.sub(r"^[\u4e00-\u9fff]+\s+", "", s.strip())  # a headword before the meaning: "嫉妒 to be jealous of"
    s = re.sub(r"^\(bound form\)\s*", "", s)
    return re.sub(r"\s+", " ", s).strip()


def join_senses(senses: list[str]) -> str:
    """The senses joined with "; " up to MAX_MEANING. A first sense that is too long is cut at its first comma or colon,
    then at the last whole word."""
    out = ""
    for s in dict.fromkeys(x for x in senses if x):
        add = s if not out else out + "; " + s
        if len(add) > MAX_MEANING:
            if not out:
                out = re.split(r"[,:;]", s.strip("() "))[0].strip()
                if len(out) > MAX_MEANING:
                    out = out[: MAX_MEANING - 1].rsplit(" ", 1)[0] + "…"
            break
        out = add
    return out


def meaning(entries: list[tuple[str, list[str]]], reading: str, names: bool = False) -> str | None:
    """A short meaning: the senses of the entries with this reading (common nouns first), cut to MAX_MEANING.
    names: keep the senses that SKIP_SENSE leaves out (surnames, places), for a character that has nothing else."""
    lower = [e for e in entries if e[0][:1].islower()]
    same = [e for e in lower if e[0].lower() == reading] or [e for e in lower if e[0][:-1].lower() == reading[:-1]]
    pool = (same or lower or entries) if names else (same or lower)
    senses = [clean_sense(s) for e in pool for s in e[1] if s and (names or not SKIP_SENSE.match(s.strip()))]
    return join_senses(senses) or None


def short(text: str) -> str:
    """The first senses of a TBCL word meaning ("to love / love" -> "to love; love"), cut to MAX_MEANING."""
    senses = [clean_sense(s) for s in re.split(r"\s*/\s*|;\s*", text or "")]
    return join_senses([s for s in senses if s and not SKIP_SENSE.match(s)])


def level_num(level: str) -> float:
    return float(level.rstrip("*")) + (0.5 if level.endswith("*") else 0)


def cedict_word(c: str, entries: list, dict_words: dict, z: str) -> dict | None:
    """For a character that CC-CEDICT gives only as part of a word ("used in 餛飩"): that word as the example, in the
    shape of a TBCL word row, when it says the character with the sound of z (the tone can differ: 飩 is ㄊㄨㄣˊ alone,
    neutral in 餛飩; the caller then uses the reading of the word)."""
    for _, senses in entries:
        for s in senses:
            for w in re.findall(r"([\u4e00-\u9fff]{2,4})", s if s.startswith("used in") else ""):
                if w not in dict_words or c not in w:
                    continue
                py, wsenses = dict_words[w]
                marked = "".join(to_tone(p) for p in py.lower().split())
                said = word_zhuyin(w, marked)
                if len(said) == len(w) and toneless(said[w.index(c)]) == toneless(z):
                    return {"ID": "cedict", "Traditional": w, "Pinyin": marked, "Meaning": "/".join(wsenses)}
    return None


def toneless(z: str) -> str:
    return re.sub("[ˊˇˋ˙]", "", z)


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--tbcl", required=True, type=Path, help="a clone of ivankra/tocfl")
    ap.add_argument("--cedict", required=True, type=Path)
    ap.add_argument("--animcjk", required=True, type=Path, help="a clone of parsimonhi/animCJK")
    ap.add_argument("--mmah", required=True, type=Path, help="graphics.txt of skishore/makemeahanzi")
    a = ap.parse_args()

    with open(a.tbcl / "expanded" / "tbcl-chars.csv", encoding="utf-8") as f:
        chars = list({r["ID"]: r for r in reversed(list(csv.DictReader(f)))}.values())[::-1]
    with open(a.tbcl / "tbcl-cedict.csv", encoding="utf-8") as f:
        word_meaning = {r["ID"]: r["Meaning"] for r in csv.DictReader(f)}
    with open(a.tbcl / "expanded" / "tbcl.csv", encoding="utf-8") as f:
        words = [
            {**r, "Meaning": r["Meaning"] or word_meaning.get(r["ID"], "")}
            for r in csv.DictReader(f)
            if CJK.match(r["Traditional"] or "")
        ]
    cedict, dict_words = load_cedict(a.cedict)

    # Every reading TBCL gives a character as a word of its own (地: de and dì), most basic first.
    single: dict[str, list[dict]] = defaultdict(list)
    by_char: dict[str, list[dict]] = defaultdict(list)
    for w in words:
        t = w["Traditional"]
        if len(t) == 1 and w["Pinyin"]:
            single[t].append(w)
        elif 2 <= len(t) <= 4:
            for c in set(t):
                by_char[c].append(w)
    for entries in single.values():
        entries.sort(key=lambda w: (level_num(w["Level"]), -int(w["WFreq"] or 0)))
    word_z_cache: dict[str, list[str]] = {}

    def z_of(w: dict) -> list[str]:
        # The written forms of one TBCL word share its ID (照相, 照像).
        key = w["ID"] + w["Traditional"]
        if key not in word_z_cache:
            word_z_cache[key] = word_zhuyin(w["Traditional"], w["Pinyin"])
        return word_z_cache[key]

    out = []
    for r in chars:
        c, lv = r["char"], r["Level"]
        if lv not in BAND_OF:
            raise SystemExit(f"unknown TBCL level {lv!r} for {c}")
        # Example words with a meaning and a reading for every character: at the character's level or below first,
        # then the most frequent.
        pool = sorted(
            (w for w in by_char.get(c, []) if short(w["Meaning"]) and len(z_of(w)) == len(w["Traditional"])),
            key=lambda w: (level_num(w["Level"]) > level_num(lv), -int(w["WFreq"] or 0), len(w["Traditional"])),
        )
        neutral_in_cedict = any(py.endswith("5") for py, _ in cedict.get(c, []))
        readings = []  # (Bopomofo, tone3 pinyin) of the character alone, most basic first
        for py in [PARTICLES[c]] if c in PARTICLES else [w["Pinyin"].split("/")[0] for w in single.get(c, [])]:
            if tone3(py).endswith("5") and not neutral_in_cedict:
                s = zhuyin.syllables_of(c)[0]
                py = s["pinyin"]
            readings.append((WRITTEN.get(c, to_zhuyin(py)), tone3(py)))
        if not readings and pool:
            w = pool[0]
            parts = split_pinyin(w["Traditional"], w["Pinyin"])
            at = w["Traditional"].index(c)
            readings.append((z_of(w)[at], tone3(parts[at]) if parts else tone3(zhuyin.syllables_of(c)[0]["pinyin"])))
        if not readings:
            s = zhuyin.syllables_of(c)[0]
            readings.append((WRITTEN.get(c, s["zhuyin"]), tone3(s["pinyin"])))
        # The example word must say the character with the same reading (地方 is not an example of 地 read ˙ㄉㄜ).
        # The first reading with such a word wins.
        z, reading, word = readings[0][0], readings[0][1], None
        for rz, rpy in readings:
            same = [w for w in pool if z_of(w)[w["Traditional"].index(c)] == rz]
            if same:
                z, reading, word = rz, rpy, same[0]
                break
        own = next((w for w in single.get(c, []) if tone3(w["Pinyin"].split("/")[0]) == reading), None)
        english = meaning(cedict.get(c, []), reading) or (short(own["Meaning"]) if own else None)
        if not english and not word:
            word = cedict_word(c, cedict.get(c, []), dict_words, z)
            if word:
                z = z_of(word)[word["Traditional"].index(c)]
        if not english and not word:
            english = meaning(cedict.get(c, []), reading, names=True)
        out.append(
            {
                "char": c,
                "level": lv,
                "band": BAND_OF[lv],
                "zhuyin": z,
                "english": english,
                "word": word["Traditional"] if word else None,
                "word_zhuyin": " ".join(z_of(word)) if word else None,
                "word_english": short(word["Meaning"]) if word else None,
            }
        )

    # The writing choices: the same Bopomofo first, then the same sound with another tone. A choice that makes a real
    # word in place of the character (台 in 臺灣) would be a second right answer, so it is left out.
    def rhyme(z: str) -> str:
        _, final, tone = zhuyin.split_zhuyin(z)
        return f"{final}{tone}"

    by_z: dict[str, list[str]] = defaultdict(list)
    by_t: dict[str, list[str]] = defaultdict(list)
    by_r: dict[str, list[str]] = defaultdict(list)
    for x in out:
        by_z[x["zhuyin"]].append(x["char"])
        by_t[toneless(x["zhuyin"])].append(x["char"])
        by_r[rhyme(x["zhuyin"])].append(x["char"])
    for x in out:
        c, w = x["char"], x["word"]
        alikes = []
        for o in [*by_z[x["zhuyin"]], *by_t[toneless(x["zhuyin"])], *by_r[rhyme(x["zhuyin"])]]:
            if o == c or o in alikes:
                continue
            if w and w.replace(c, o) in dict_words:
                continue
            alikes.append(o)
            if len(alikes) >= MAX_ALIKES:
                break
        x["sound_alikes"] = alikes

    # Stroke data for the handwriting mode: the Taiwan stroke order first, the mainland order for the rest.
    graphics: dict[str, dict[str, dict]] = {"tw": {}, "cn": {}}
    for key, path in (("tw", a.animcjk / "graphicsZhHant.txt"), ("cn", a.mmah)):
        for line in path.read_text(encoding="utf-8").splitlines():
            g = json.loads(line)
            graphics[key][g["character"]] = g
    HANZI.mkdir(exist_ok=True)
    for x in out:
        source = next((k for k in ("tw", "cn") if x["char"] in graphics[k]), None)
        x["strokes"] = len(graphics[source][x["char"]]["medians"]) if source else 0
        x["stroke_order"] = source
        if source:
            g = graphics[source][x["char"]]
            (HANZI / f"{ord(x['char']):x}.json").write_text(
                json.dumps({"s": g["strokes"], "m": g["medians"]}, separators=(",", ":")) + "\n", encoding="utf-8"
            )
    shutil.copy(a.animcjk / "licenses" / "APL" / "english" / "ARPHICPL.TXT", HANZI / "ARPHICPL.TXT")

    data = {
        "about": (
            "The 3,100 characters of the Taiwan Benchmarks for the Chinese Language (TBCL), which the TOCFL uses for its"
            " questions, grouped by the CEFR level of the TOCFL score report. Built by backend/tools/build_tocfl.py."
        ),
        "bands": [{"band": b, "levels": lvs} for b, lvs in BANDS.items()],
        "chars": out,
    }
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    counts = {b: sum(1 for x in out if x["band"] == b) for b in BANDS}
    no_meaning = sum(1 for x in out if not x["english"])
    no_word = sum(1 for x in out if not x["word"])
    nothing = [x["char"] for x in out if not x["english"] and not x["word"]]
    few = sum(1 for x in out if len(x["sound_alikes"]) < 3)
    order = {k: sum(1 for x in out if x["stroke_order"] == k) for k in ("tw", "cn", None)}
    print(
        f"{len(out)} characters {counts}; no meaning: {no_meaning}; no word: {no_word};"
        f" neither: {''.join(nothing) or 'none'}; under 3 sound-alikes: {few}; stroke order: {order}"
    )


if __name__ == "__main__":
    main()
