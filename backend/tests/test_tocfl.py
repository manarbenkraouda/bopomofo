"""TOCFL characters (beta): the TBCL list by CEFR level, the target level setting, the answers, their stats, levels, and
the coach steps on them."""

import pytest

from app import coach, db, levels, stats, tocfl
from tests.test_coach import fake, unlock_all

H = {"Authorization": "Bearer token-a"}


@pytest.fixture()
def tmpdb(pg, monkeypatch):
    monkeypatch.setattr(coach.settings, "LIVE", False)
    monkeypatch.setattr(coach.settings, "ALPHABET_GATE", 0)
    monkeypatch.setattr(coach.settings, "RULES_GATE", False)
    unlock_all()


def answer(char, picked, mode="read", step=None, try_n=0):
    ok = char == picked
    return db.add_event(
        {
            "area": "tocfl",
            "mode": mode,
            "item": char,
            "ok": ok,
            "first_try": ok and try_n == 0,
            "details": {"step": step} if step else {},
            "units": [
                {
                    "kind": tocfl.MODES[mode],
                    "expected": char,
                    "actual": picked,
                    "ok": ok,
                    "try_n": try_n,
                    "ctx": tocfl.chars()[char]["band"],
                }
            ],
        }
    )


def test_the_list_has_every_tbcl_character_by_cefr_level():
    chars = tocfl.chars()
    assert len(chars) == 3100
    counts = {b: sum(1 for c in chars.values() if c["band"] == b) for b in tocfl.BANDS}
    assert counts == {"A1": 504, "A2": 297, "B1": 320, "B2": 779, "C1": 600, "C2": 600}
    assert len(tocfl.pool("A2")) == 801 and len(tocfl.pool("C2")) == 3100
    # Every character has a reading, and a meaning or a word to show it in. Its word reads it the same way.
    for c in chars.values():
        assert c["zhuyin"] and (c["english"] or c["word"])
        if c["word"]:
            assert c["word_zhuyin"].split(" ")[c["word"].index(c["char"])] == c["zhuyin"]
    assert chars["行"]["word"] == "銀行" and chars["行"]["zhuyin"] == "ㄏㄤˊ"


def test_a_target_never_allows_a_higher_level():
    c1 = next(c for c, x in tocfl.chars().items() if x["band"] == "C1")
    assert tocfl.allowed("的", "A1") and not tocfl.allowed(c1, "A2") and tocfl.allowed(c1, "C2")
    assert not tocfl.allowed("abc", "C2")


def test_the_target_level_is_a_setting(client):
    me = client.get("/api/me", headers=H).json()
    assert me["tocfl_level"] == "A1" and me["tocfl_level_set"] is False
    me = client.put("/api/settings", json={"tocfl_level": "B2"}, headers=H).json()
    assert me["tocfl_level"] == "B2" and me["tocfl_level_set"] is True
    assert client.put("/api/settings", json={"tocfl_level": "D1"}, headers=H).status_code == 422
    assert client.get("/api/me", headers={"Authorization": "Bearer token-b"}).json()["tocfl_level_set"] is False


def test_answers_feed_the_stats_and_the_levels(tmpdb):
    db.save_settings({"tocfl_level": "A2"})
    answer("是", "事", mode="type")
    answer("是", "是", mode="type", try_n=1)
    answer("的", "的")
    s = stats.tocfl_stats()
    assert s["target"] == "A2" and s["chosen"]
    a1 = next(b for b in s["bands"] if b["band"] == "A1")
    assert a1["type"]["n"] == 1 and a1["type"]["acc"] == 0.0 and a1["read"]["seen"] == 1
    assert {"mode": "type", "expected": "是", "picked": "事", "same_sound": True, "n": 1} in s["mixups"]
    assert [w["char"] for w in s["weak"]] == ["是"]
    with db.conn() as c:
        keys = {(r["exercise"], r["item"]) for r in c.execute("SELECT exercise, item FROM level_items")}
    assert {("tocfl/read", "char:的"), ("tocfl/type", "char:是")} <= keys
    assert levels.exercise_of("/tocfl?mode=type&chars=是") == "tocfl/type"
    assert stats._href("tocfl", "char_type", "是", ["事"]) == "/tocfl?mode=type&chars=%E6%98%AF%2C%E4%BA%8B"
    assert "tocfl" in stats.compute()


def test_clean_step_needs_a_chosen_level_and_drops_higher_characters(tmpdb):
    op = levels.opened()
    c1 = next(c for c, x in tocfl.chars().items() if x["band"] == "C1")
    raw = {"type": "tocfl_read", "chars": ["的", c1, "的", "abc", 3], "target": 12}
    assert coach.cleaning.clean_step(raw, set(), op=op) is None
    db.save_settings({"tocfl_level": "A2"})
    s = coach.cleaning.clean_step(raw, set(), op=op)
    assert s["type"] == "tocfl_read" and s["params"]["chars"] == ["的"]
    m = coach.cleaning.clean_milestone(
        {"title": "t", "area": "tocfl", "unit": "char_type", "expected": [], "min_acc": 80, "window": 30}
    )
    assert m["criterion"]["expected"] == []
    only_c1 = {"title": "t", "area": "tocfl", "unit": "char_read", "expected": [c1], "min_acc": 80, "window": 30}
    assert coach.cleaning.clean_milestone(only_c1) is None
    assert coach.cleaning.clean_milestone({**only_c1, "area": "characters"}) is None


def test_a_tocfl_step_counts_only_its_mode_and_characters(tmpdb):
    db.save_settings({"tocfl_level": "A1"})
    coach.build("test", run_pipeline=fake([{"type": "tocfl_type", "chars": ["是", "的"], "target": 3}]))
    st = coach.state()["steps"][0]
    assert st["href"].startswith("/tocfl?mode=type&chars=") and st["href"].endswith(f"&step={st['id']}")
    answer("是", "是", mode="type")  # outside the step
    answer("是", "是", mode="type", step=st["id"])
    answer("的", "地", mode="type", step=st["id"])
    answer("是", "是", mode="read", step=st["id"])  # another mode: does not count
    answer("一", "一", mode="type", step=st["id"])  # another character: does not count
    assert coach.progress.step_progress(coach.store.step(st["id"])) == {"progress": 1, "tried": 2, "right": 1}
    c = {"area": "tocfl", "unit": "char_type", "expected": [], "min_acc": 50, "window": 4}
    assert coach.progress.milestone_progress(c) == {"n": 4, "value": 75.0, "reached": True}


def write(char, statuses, help_=False, learn=False, step=None):
    """A character written by hand: one char_write unit and one char_stroke unit per stroke (its first attempt)."""
    right = all(x in ("ok", "rough") for x in statuses)
    good = right and not help_ and not learn
    details = {"learn": True} if learn else {}
    if step:
        details["step"] = step
    return db.add_event(
        {
            "area": "tocfl",
            "mode": "write",
            "item": char,
            "ok": good,
            "first_try": good,
            "help": help_,
            "details": details,
            "units": [
                {"kind": "char_write", "expected": char, "actual": char, "ok": right, "help": help_ or learn},
                *(
                    {"kind": "char_stroke", "expected": char, "actual": x, "ok": x in ("ok", "rough"), "pos": i}
                    for i, x in enumerate(statuses)
                ),
            ],
        }
    )


def test_every_writable_character_has_its_strokes():
    from pathlib import Path

    folder = Path(tocfl.FILE).parent / "hanzi"
    writable = [c for c in tocfl.chars() if tocfl.writable(c)]
    assert len(writable) == 3095 and not tocfl.writable("痠")
    for c in writable:
        assert (folder / f"{ord(c):x}.json").is_file()
    assert sum(1 for c in writable if tocfl.chars()[c]["stroke_order"] == "tw") == 1770


def test_handwriting_feeds_stats_levels_and_steps(tmpdb):
    db.save_settings({"tocfl_level": "A1"})
    write("十", ["ok", "ok"])
    write("是", ["ok", "order", "reversed", "ok", "ok", "ok", "ok", "ok", "ok"])
    s = stats.tocfl_stats()
    a1 = next(b for b in s["bands"] if b["band"] == "A1")
    assert a1["write"]["n"] == 2 and a1["write"]["acc"] == 50.0
    assert s["strokes"] == [{"char": "是", "strokes": 9, "errors": 2, "kinds": {"order": 1, "reversed": 1}}]
    assert s["stroke_kinds"] == {"order": 1, "reversed": 1}
    # The strokes stay out of the item stats, like the Bopomofo strokes.
    assert not [i for i in stats.compute()["items"] if i["kind"] == "char_stroke"]
    with db.conn() as c:
        keys = {(r["exercise"], r["item"]) for r in c.execute("SELECT exercise, item FROM level_items")}
    assert ("tocfl/write", "char:十") in keys
    op = levels.opened()
    raw = {"type": "tocfl_write", "chars": ["十", "痠", "是"], "learn": True, "target": 8}
    step = coach.cleaning.clean_step(raw, set(), op=op)
    assert step["params"] == {"chars": ["十", "是"], "learn": True}
    coach.build("test", run_pipeline=fake([raw]))
    st = coach.state()["steps"][0]
    assert st["href"].startswith("/tocfl?mode=write&chars=") and "&learn=1" in st["href"]
    write("十", ["ok", "ok"], learn=True, step=st["id"])
    write("是", ["ok"] * 9, step=st["id"])
    # A learn step counts every right copy, traced or not.
    assert coach.progress.step_progress(coach.store.step(st["id"])) == {"progress": 2, "tried": 2, "right": 2}
    # A traced copy is never a right answer from memory.
    assert stats.tocfl_stats()["bands"][0]["write"]["acc"] == 50.0
