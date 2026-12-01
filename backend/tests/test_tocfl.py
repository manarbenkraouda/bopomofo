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
                    "kind": "char_read" if mode == "read" else "char_write",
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
    answer("是", "事", mode="write")
    answer("是", "是", mode="write", try_n=1)
    answer("的", "的")
    s = stats.tocfl_stats()
    assert s["target"] == "A2" and s["chosen"]
    a1 = next(b for b in s["bands"] if b["band"] == "A1")
    assert a1["write"]["n"] == 1 and a1["write"]["acc"] == 0.0 and a1["read"]["seen"] == 1
    assert {"mode": "write", "expected": "是", "picked": "事", "same_sound": True, "n": 1} in s["mixups"]
    assert [w["char"] for w in s["weak"]] == ["是"]
    with db.conn() as c:
        keys = {(r["exercise"], r["item"]) for r in c.execute("SELECT exercise, item FROM level_items")}
    assert {("tocfl/read", "char:的"), ("tocfl/write", "char:是")} <= keys
    assert levels.exercise_of("/tocfl?mode=write&chars=是") == "tocfl/write"
    assert stats._href("tocfl", "char_write", "是", ["事"]) == "/tocfl?mode=write&chars=%E6%98%AF%2C%E4%BA%8B"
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
        {"title": "t", "area": "tocfl", "unit": "char_write", "expected": [], "min_acc": 80, "window": 30}
    )
    assert m["criterion"]["expected"] == []
    only_c1 = {"title": "t", "area": "tocfl", "unit": "char_read", "expected": [c1], "min_acc": 80, "window": 30}
    assert coach.cleaning.clean_milestone(only_c1) is None
    assert coach.cleaning.clean_milestone({**only_c1, "area": "characters"}) is None


def test_a_tocfl_step_counts_only_its_mode_and_characters(tmpdb):
    db.save_settings({"tocfl_level": "A1"})
    coach.build("test", run_pipeline=fake([{"type": "tocfl_write", "chars": ["是", "的"], "target": 3}]))
    st = coach.state()["steps"][0]
    assert st["href"].startswith("/tocfl?mode=write&chars=") and st["href"].endswith(f"&step={st['id']}")
    answer("是", "是", mode="write")  # outside the step
    answer("是", "是", mode="write", step=st["id"])
    answer("的", "地", mode="write", step=st["id"])
    answer("是", "是", mode="read", step=st["id"])  # the other mode: does not count
    answer("一", "一", mode="write", step=st["id"])  # another character: does not count
    assert coach.progress.step_progress(coach.store.step(st["id"])) == {"progress": 1, "tried": 2, "right": 1}
    c = {"area": "tocfl", "unit": "char_write", "expected": [], "min_acc": 50, "window": 4}
    assert coach.progress.milestone_progress(c) == {"n": 4, "value": 75.0, "reached": True}
