"use client";

import { type Stats as Data } from "@/lib/api";
import Link from "next/link";
import { accTone, tint } from "./charts";
import { percent } from "./display";

const href = (mode: "read" | "write", chars: string[]) =>
  "/tocfl?mode=" + mode + "&chars=" + encodeURIComponent(chars.join(","));
const MODE_NAME = { read: "Read", write: "Write" } as const;

// ---------- TOCFL characters (beta) ----------

export function TocflView({ data }: { data: Data }) {
  const t = data.tocfl;
  if (!t || !t.bands.some((b) => b.read.seen || b.write.seen))
    return (
      <div className="card p-6 text-muted">
        No TOCFL characters yet. Pick your TOCFL level in{" "}
        <Link className="text-accent underline" href="/settings#tocfl">
          Settings
        </Link>
        , then open TOCFL to read and write the characters of your level.
      </div>
    );
  const shown = t.bands.filter((b) => b.in_target || b.read.seen || b.write.seen);
  return (
    <div className="grid items-start gap-4 md:gap-5 lg:grid-cols-[1.3fr_1fr]">
      <section className="card p-4 md:p-5">
        <h2 className="font-semibold">
          TOCFL characters <span className="chip ml-1 !border-accent text-accent">Beta</span>
        </h2>
        <p className="mb-3 text-xs text-muted">
          Your level: {t.target}
          {t.chosen ? "" : " (until you pick one in Settings)"}. Known: right on the first try, fast, on 2 days or more.
          Accuracy: first tries in this range.
        </p>
        <table className="w-full text-sm tabular-nums">
          <thead className="text-xs text-muted">
            <tr>
              <th className="text-left font-normal">Level</th>
              {(["read", "write"] as const).map((m) => (
                <th key={m} className="text-right font-normal">
                  {MODE_NAME[m]}: known · seen · right
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((b) => (
              <tr key={b.band} className={b.in_target ? "" : "opacity-60"}>
                <td className="py-1.5">
                  <b>{b.band}</b> <span className="text-xs text-muted">{b.chars} characters</span>
                </td>
                {(["read", "write"] as const).map((m) => (
                  <td key={m} className="py-1.5 text-right">
                    {b[m].known} · {b[m].seen}
                    {" · "}
                    <span style={{ color: accTone(b[m].acc) }}>{percent(b[m].acc)}</span>
                    <div className="ml-auto mt-1 h-1.5 w-28 rounded bg-raise">
                      <div
                        className="h-full rounded"
                        style={{ width: (100 * b[m].known) / Math.max(1, b.chars) + "%", background: "var(--ok)" }}
                      />
                    </div>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {(["read", "write"] as const).map((m) => {
          const weak = t.weak.filter((w) => w.mode === m);
          if (!weak.length) return null;
          return (
            <div key={m} className="mt-5">
              <h3 className="mb-2 text-sm font-semibold">{MODE_NAME[m]}: missed most</h3>
              <div className="flex flex-wrap gap-1.5">
                {weak.slice(0, 24).map((w) => (
                  <Link
                    key={w.char}
                    href={href(m, [w.char])}
                    title={(w.english ? w.english + " · " : "") + w.ok + " right of " + w.n}
                    className="cjk flex min-w-12 flex-col items-center rounded-xl border px-2 py-1.5 transition hover:border-accent"
                    style={{ borderColor: tint(accTone(w.acc), 60), background: tint(accTone(w.acc), 14) }}
                  >
                    <span className="text-xl leading-tight">{w.char}</span>
                    <span className="text-[10px] text-muted">
                      {percent(w.acc)} · {w.n}
                    </span>
                  </Link>
                ))}
              </div>
              <Link
                className="btn mt-3 inline-flex"
                href={href(
                  m,
                  weak.slice(0, 12).map((w) => w.char),
                )}
              >
                Train the missed characters
              </Link>
            </div>
          );
        })}
      </section>
      <section className="card p-4 md:p-5">
        <h2 className="mb-3 font-semibold">Taken for another character</h2>
        {t.mixups.length ? (
          t.mixups.map((x) => (
            <Link
              key={x.mode + x.expected + ">" + x.picked}
              href={href(x.mode, [x.expected, x.picked])}
              className="cjk flex items-center gap-3 rounded-lg px-1.5 py-1 text-sm hover:bg-raise"
            >
              <span className="w-10 text-xs text-muted">{MODE_NAME[x.mode]}</span>
              <b className="text-lg">{x.expected}</b>
              <span className="text-muted">→</span>
              <span className="text-bad text-lg">{x.picked}</span>
              {x.same_sound && <span className="text-xs text-muted">same sound</span>}
              <span className="ml-auto text-xs text-muted">{x.n}×</span>
            </Link>
          ))
        ) : (
          <div className="text-sm text-muted">No mix-ups in this range.</div>
        )}
      </section>
    </div>
  );
}
