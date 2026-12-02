"""TOCFL characters: the TBCL list in frontend/public/data/tocfl.json, by CEFR level (A1 to C2).

The TOCFL tests the characters of the Taiwan Benchmarks for the Chinese Language (TBCL); its score report maps each CEFR
level to TBCL levels (tools/build_tocfl.py has the sources). The learner picks the level they aim at in Settings
(settings "tocfl_level"). The exercises and the coach use the characters of that level and of every level below it, never
a higher one: a learner who aims at A2 gets the 801 characters of A1 and A2, and C2 gets all 3,100.
"""

from __future__ import annotations

import json
from functools import cache
from pathlib import Path

from . import db

FILE = Path(__file__).resolve().parents[2] / "frontend" / "public" / "data" / "tocfl.json"
BANDS = ("A1", "A2", "B1", "B2", "C1", "C2")
DEFAULT_BAND = "A1"
# The three modes, with the unit kind of their answers. read: see a character, pick its meaning. type: see its sound and
# meaning, pick it among characters that sound the same (as on a Bopomofo keyboard; the TOCFL writing test is typed).
# write: write it by hand, stroke by stroke (char_stroke units hold each stroke).
MODES = {"read": "char_read", "type": "char_type", "write": "char_write"}
KINDS = tuple(MODES.values())
MODE_OF_KIND = {kind: mode for mode, kind in MODES.items()}
# The coach step type of each mode.
STEP_MODE = {"tocfl_read": "read", "tocfl_type": "type", "tocfl_write": "write"}


@cache
def data() -> dict:
    try:
        return json.loads(FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"bands": [], "chars": []}


@cache
def chars() -> dict[str, dict]:
    """The characters by text, in the order of the list (TBCL level, then frequency)."""
    return {c["char"]: c for c in data().get("chars") or []}


def chosen() -> bool:
    """True when the learner picked a TOCFL level in Settings. The coach plans TOCFL steps only then."""
    return bool(db.current_user()) and db.get_settings().get("tocfl_level") in BANDS


def target() -> str:
    """The CEFR level the learner aims at, A1 until they pick one."""
    v = db.get_settings().get("tocfl_level") if db.current_user() else None
    return v if v in BANDS else DEFAULT_BAND


def bands_up_to(band: str) -> tuple[str, ...]:
    return BANDS[: BANDS.index(band) + 1] if band in BANDS else BANDS[:1]


def pool(band: str | None = None) -> list[str]:
    """The characters of the target level and every level below it, in list order."""
    open_bands = bands_up_to(band or target())
    return [c for c, x in chars().items() if x["band"] in open_bands]


def allowed(c: str, band: str | None = None) -> bool:
    x = chars().get(c)
    return bool(x) and x["band"] in bands_up_to(band or target())


def writable(c: str) -> bool:
    """The handwriting mode needs the strokes of the character: 5 characters of the list have none."""
    return bool((chars().get(c) or {}).get("strokes"))
