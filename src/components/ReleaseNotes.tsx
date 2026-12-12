import type { ReactNode } from "react";
import { ExternalLink } from "./ExternalLink";

/**
 * Catatan rilis GitHub (Markdown) sebagai elemen React biasa, tanpa HTML mentah.
 * Mendukung judul, daftar bertingkat, paragraf, **tebal**, `kode`, dan [link](https://…).
 * Bagian "What's Changed" buatan GitHub dan baris "Full Changelog" dibuang.
 */
type Block =
  | { kind: "heading"; level: number; text: string }
  | { kind: "item"; depth: number; text: string }
  | { kind: "para"; text: string };

const STOP = /^(#{1,6}\s+(what'?s changed|new contributors)\b|\*\*full changelog\*\*)/i;

export function parseNotes(md: string): Block[] {
  const blocks: Block[] = [];
  let last: Block | null = null;
  for (const raw of md.replace(/\r/g, "").replace(/<[^>]*>/g, "").split("\n")) {
    const line = raw.replace(/\t/g, "  ");
    const trimmed = line.trim();
    if (STOP.test(trimmed)) break;
    if (!trimmed) {
      last = null;
      continue;
    }
    const indent = line.length - line.trimStart().length;
    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    const item = /^[-*+]\s+(.*)$/.exec(trimmed);
    if (heading) {
      last = { kind: "heading", level: heading[1].length, text: heading[2].replace(/#+\s*$/, "") };
      blocks.push(last);
      last = null;
    } else if (item) {
      last = { kind: "item", depth: Math.min(3, Math.floor(indent / 2)), text: item[1] };
      blocks.push(last);
    } else if (last && (last.kind === "para" || (last.kind === "item" && indent > 0))) {
      last.text += ` ${trimmed}`;
    } else {
      last = { kind: "para", text: trimmed };
      blocks.push(last);
    }
  }
  return blocks;
}

const INLINE = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\[([^\]]+)\]\((https:\/\/[^)\s]+)\))/g;

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    const key = m.index;
    if (m[1]) out.push(<code key={key} className="rounded bg-surface-2 px-1 py-px font-mono text-[12px] text-ink">{m[1].slice(1, -1)}</code>);
    else if (m[2]) out.push(<strong key={key} className="font-semibold text-ink">{m[2].slice(2, -2)}</strong>);
    else out.push(<ExternalLink key={key} href={m[5]} icon={false}>{m[4]}</ExternalLink>);
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

export function ReleaseNotes({ notes }: { notes: string }) {
  const blocks = parseNotes(notes);
  if (!blocks.length) return null;
  return (
    <div className="space-y-2 text-[13px] leading-relaxed text-ink-2">
      {blocks.map((b, i) =>
        b.kind === "heading" ? (
          <p key={i} className={b.level <= 2 ? "pt-1 text-sm font-semibold text-ink" : "pt-1 text-[11px] font-semibold tracking-wider text-mute uppercase"}>
            {inline(b.text)}
          </p>
        ) : b.kind === "item" ? (
          <p key={i} className="relative pl-4" style={{ marginLeft: `${b.depth * 16}px` }}>
            <span className="absolute top-[0.6em] left-1 size-1 rounded-full bg-mute" aria-hidden />
            {inline(b.text)}
          </p>
        ) : (
          <p key={i}>{inline(b.text)}</p>
        ),
      )}
    </div>
  );
}
