"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { BANDS, isBand, poolOf, type Band, type TocflData } from "@/lib/tocfl";

/** The TOCFL level the learner aims at. The TOCFL exercises use its characters and those of every level below it. */
export function TocflLevel() {
  const [level, setLevel] = useState<Band | null>(null);
  const [chosen, setChosen] = useState(false);
  const [counts, setCounts] = useState<Partial<Record<Band, number>>>({});
  const [note, setNote] = useState("");
  useEffect(() => {
    let stop = false;
    api
      .me()
      .then((m) => {
        if (stop) return;
        setLevel(isBand(m.tocfl_level) ? m.tocfl_level : "A1");
        setChosen(!!m.tocfl_level_set);
      })
      .catch(() => {});
    fetch("/data/tocfl.json")
      .then((r) => r.json() as Promise<TocflData>)
      .then((d) => !stop && setCounts(Object.fromEntries(BANDS.map((b) => [b, poolOf(d, b).length]))))
      .catch(() => {});
    return () => {
      stop = true;
    };
  }, []);
  const choose = (b: Band) => {
    setNote("Saving…");
    api
      .saveSettings({ tocfl_level: b })
      .then((m) => {
        setLevel(isBand(m.tocfl_level) ? m.tocfl_level : b);
        setChosen(true);
        setNote("Saved");
      })
      .catch((e: Error) => setNote(e.message));
  };
  if (!level) return null;
  return (
    <div id="tocfl" className="card flex scroll-mt-4 flex-col gap-3 p-5">
      <div>
        <h2 className="font-semibold">
          TOCFL level <span className="chip ml-1 !border-accent text-accent">Beta</span>
        </h2>
        <p className="mt-1 text-sm text-muted">
          The level you aim at in the TOCFL. The TOCFL exercise uses the characters of this level and of every level
          below it, from the official list that the TOCFL uses (TBCL).
          {!chosen && " Until you pick one, it uses A1."}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {BANDS.map((b) => (
          <button key={b} className="chip" data-active={chosen && level === b} onClick={() => choose(b)}>
            {b}
            {counts[b] ? " · " + counts[b]!.toLocaleString("en") + " characters" : ""}
          </button>
        ))}
        {note && <span className="text-xs text-muted">{note}</span>}
      </div>
    </div>
  );
}
