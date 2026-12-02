"""Checks on the model's steps and milestones. Unknown symbols are dropped and numbers are clamped."""

from __future__ import annotations

import re

from .. import characters, db, levels, tocfl
from ..numbers import BANDS, MAX, band
from ..zhuyin import RULES
from . import validate
from .settings import DEFAULT_TARGET, MAX_SENTENCES, SYMBOL_TYPES, TYPES


def clean_step(s: dict, known_texts: set[str], scale: float = 1.0, op: dict | None = None) -> dict | None:
    """One step from the model, checked. Returns None when it cannot be measured or when the level has not unlocked its exercise.
    op: what the level opens (levels.opened()); read here when not given."""
    t = s.get("type")
    if t not in TYPES:
        return None
    op = op or levels.opened()
    if not levels.step_allowed(
        t,
        {"source": s.get("source"), "mode": s.get("mode")} if t in ("speak_sounds", "tone_rules", "numbers") else None,
        op,
    ):
        return None
    meta = {"finding_ids": [validate.text(x, 60) for x in (s.get("finding_ids") or []) if x][:6], "review": ""}
    if t == "speak_sentences":
        ids: list[tuple[int, str]] = []
        for i in s.get("sentence_ids") or []:
            row = db.get_sentence(validate.integer(i, 0, 10**9, 0))
            if row and row["hanzi"] not in [x[1] for x in ids]:
                ids.append((row["id"], row["hanzi"]))
        for txt in s.get("texts") or []:
            txt = str(txt).strip()
            if txt in known_texts and txt not in [x[1] for x in ids]:
                row = next((r for r in db.list_sentences(500) if r["hanzi"] == txt), None) or db.add_sentence(
                    {"hanzi": txt}, "coach", "coach"
                )
                ids.append((row["id"], row["hanzi"]))
        ids = ids[:MAX_SENTENCES]
        new = s.get("new") if isinstance(s.get("new"), dict) else {}
        f = new.get("focus") if isinstance(new.get("focus"), dict) else {}
        count = min(validate.integer(new.get("count"), 0, 4, 0), MAX_SENTENCES - len(ids))
        if not ids and not count:
            return None
        p = {
            "ids": [i for i, _ in ids],
            "texts": [h for _, h in ids],
            "reps": validate.integer(s.get("reps"), 1, 10, 2),
            "min_score": validate.integer(s.get("min_score"), 60, 100, 85),
        }
        if count:
            p["new"] = {
                "count": count,
                "focus": {
                    "tones": validate.tones(f.get("tones")),
                    "pairs": validate.pairs(f.get("pairs")),
                    "syms": validate.syms(f.get("syms")),
                },
            }
        target = p["reps"] * len(ids)
    else:
        if t == "speak_sounds":
            unit = s.get("unit") if s.get("unit") in ("tone", "initial", "final") else "tone"
            p = {
                "unit": unit,
                "tones": validate.tones(s.get("tones")),
                "syms": validate.syms(s.get("syms")),
                "source": s.get("source") if s.get("source") in ("sentence", "word") else "syllable",
            }
            if (unit == "tone" and not p["tones"]) or (unit != "tone" and not p["syms"]):
                return None
            if unit == "tone" and 5 in p["tones"] and p["source"] == "syllable":
                p["source"] = "sentence"  # the neutral tone only exists after another syllable
            if not levels.step_allowed(t, p, op):
                return None
        elif t == "listen_tones":
            p = {"tones": validate.tones(s.get("tones"), allow5=False)}
            if not p["tones"]:
                return None
        elif t == "listen_sounds":
            p = {"syms": validate.syms(s.get("syms"))}
        elif t == "tone_rules":
            src = s.get("params") if isinstance(s.get("params"), dict) else s
            rules = [r for r in dict.fromkeys(str(x) for x in (src.get("rules") or [])) if r in RULES] or list(RULES)
            p = {"rules": rules, "mode": "speak" if src.get("mode") == "speak" else "quiz"}
            if src.get("learn"):
                p["learn"] = True
            if not levels.step_allowed(t, p, op):
                return None
        elif t == "numbers":
            src = s.get("params") if isinstance(s.get("params"), dict) else s
            mode = "speak" if src.get("mode") == "speak" else "listen"
            # Only the open sizes of the ladder (levels.number_bands): a learner who does not know 0-10 gets no 76,729.
            sizes = levels.open_number_bands(op).get(mode) or [BANDS[0]]
            nums = []
            for x in src.get("nums") or []:
                v = validate.integer(x, -1, MAX + 1, -1) if not isinstance(x, bool) else -1
                if 0 <= v <= MAX and v not in nums and band(v) in sizes:
                    nums.append(v)
            asked = bool(src.get("bands") or src.get("nums"))
            p = {
                "mode": mode,
                "bands": [b for b in dict.fromkeys(str(x) for x in (src.get("bands") or [])) if b in sizes],
                "nums": nums[:12],
            }
            if asked and not p["bands"] and not p["nums"]:
                p["bands"] = [sizes[-1]]  # every size asked is locked: train the newest open size, which opens the next
            if not levels.step_allowed(t, p, op):
                return None
        elif t == "characters":
            # A word must have a meaning the exercise can show: a course word, or a word of the learner's sentences.
            src = s.get("params") if isinstance(s.get("params"), dict) else s
            words = [str(x).strip() for x in src.get("chars") or [] if isinstance(x, str)]
            texts = (
                [r["hanzi"] for r in db.list_sentences(500)] if any(w not in characters.deck() for w in words) else []
            )
            p = {"chars": [w for w in dict.fromkeys(words) if characters.valid(w, texts)][:12]}
        elif t in tocfl.STEP_MODE:
            # Only for a learner who picked a TOCFL level, and only characters of that level and below: a learner who
            # aims at A2 never gets a C1 character. Handwriting needs the strokes of the character.
            if not tocfl.chosen():
                return None
            src = s.get("params") if isinstance(s.get("params"), dict) else s
            chars = [str(x).strip() for x in src.get("chars") or [] if isinstance(x, str)]
            write = t == "tocfl_write"
            p = {
                "chars": [c for c in dict.fromkeys(chars) if tocfl.allowed(c) and (not write or tocfl.writable(c))][:12]
            }
            if write and src.get("learn"):
                p["learn"] = True
        elif t in SYMBOL_TYPES:
            p = {"syms": [x for x in validate.syms(s.get("syms"), single=True) if x in op["symbols"]]}
        else:
            p = {"tones": validate.tones(s.get("tones")), "syms": validate.syms(s.get("syms"))}
            if not p["tones"] and not p["syms"]:
                return None
        if (t == "listen_sounds" or t in SYMBOL_TYPES) and not p["syms"]:
            return None
        target = max(5, min(120, round(validate.integer(s.get("target"), 5, 60, DEFAULT_TARGET[t]) * scale)))
    return {
        "type": t,
        "title": validate.text(s.get("title"), 80) or t.replace("_", " "),
        "why": validate.text(s.get("why"), 500),
        "params": p,
        "target": target,
        "minutes": validate.integer(s.get("minutes"), 1, 60, 5),
        "meta": meta,
    }


def clean_milestone(m: dict) -> dict | None:
    """Check one milestone from the model. Returns None when its area, unit, or items are not known."""
    if m.get("area") not in TYPES.values() or m.get("unit") not in (
        "tone",
        "initial",
        "final",
        "symbol",
        "score",
        "alphabet",
        "sandhi",
        "number",
        "char",
        "char_read",
        "char_type",
        "char_write",
    ):
        return None
    unit = m["unit"]
    if unit == "sandhi":
        exp = [r for r in dict.fromkeys(str(x) for x in (m.get("expected") or [])) if r in RULES]
        if m["area"] not in ("listening", "speaking"):
            return None
    elif unit == "number":
        # A number milestone counts the size bands in "expected"; empty = every number. Only open sizes can be measured.
        sizes = {b for v in levels.open_number_bands().values() for b in v}
        asked = [b for b in dict.fromkeys(str(x) for x in (m.get("expected") or [])) if b in BANDS]
        exp = [b for b in asked if b in sizes]
        if asked and not exp:
            return None
        if m["area"] != "numbers":
            return None
    elif unit == "char":
        exp = [w for w in dict.fromkeys(str(x).strip() for x in (m.get("expected") or [])) if characters.valid(w)][:12]
        if m["area"] != "characters":
            return None
    elif unit in tocfl.KINDS:
        # Empty: every character of the kind. Characters above the learner's TOCFL level are removed.
        if m["area"] != "tocfl" or not tocfl.chosen():
            return None
        asked = list(dict.fromkeys(str(x).strip() for x in (m.get("expected") or [])))
        exp = [c for c in asked if tocfl.allowed(c)][:12]
        if asked and not exp:
            return None
    else:
        exp = (
            [str(t) for t in validate.tones(m.get("expected"))]
            if unit == "tone"
            else validate.syms(m.get("expected"))
            if unit not in ("score", "alphabet")
            else []
        )
    if unit not in ("score", "alphabet", "number", *tocfl.KINDS) and not exp:
        return None
    if m["area"] == "numbers" and unit != "number":
        return None
    if (m["area"] == "characters") != (unit == "char"):
        return None
    if (m["area"] == "tocfl") != (unit in tocfl.KINDS):
        return None
    if unit == "score" and m["area"] != "speaking":
        return None
    c = {
        "area": m["area"],
        "unit": unit,
        "expected": exp,
        "min_acc": validate.integer(m.get("min_acc"), 50, 100, 90),
        "window": validate.integer(m.get("window"), 20, 200, 50),
    }
    if unit == "alphabet":
        c["window"] = 37
    # The numbers in the title always come from the criterion.
    # The model often writes the goal into the title too ("Speaking score: 95 average…"): cut from the first number.
    name = re.sub(r"\s*[:,(-]?\s*(at\s+)?\d+\s*%.*$", "", validate.text(m.get("title"), 80))
    name = re.sub(r"\s*[:,(—-]\s*(?:an?\s+)?(?:average\s+|avg\.?\s+)?\d.*$", "", name).strip(" :-,") or "Milestone"
    goal = (
        f"average {c['min_acc']} over the last {c['window']}"
        if unit == "score"
        else f"{round(37 * c['min_acc'] / 100)} of 37 symbols known"
        if unit == "alphabet"
        else f"{c['min_acc']}% of the last {c['window']}"
    )
    return {"title": f"{name}: {goal}", "why": validate.text(m.get("why"), 400), "criterion": c}


def focus_of(s: dict) -> dict:
    """The params of a step that set its focus (the items and the mode), for the model payloads."""
    p = s["params"]
    return {
        k: p[k]
        for k in (
            "unit",
            "tones",
            "syms",
            "source",
            "deck",
            "texts",
            "ids",
            "reps",
            "min_score",
            "focus",
            "rules",
            "mode",
            "learn",
            "bands",
            "nums",
            "chars",
        )
        if p.get(k) not in (None, [], "")
    }
