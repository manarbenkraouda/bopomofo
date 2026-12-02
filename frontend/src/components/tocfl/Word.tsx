import { type TocflChar } from "@/lib/tocfl";

/** The word of a character, with the character marked: 葡萄 with 萄 in the accent color. */
export function Word({ c, blank = false }: { c: TocflChar; blank?: boolean }) {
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
