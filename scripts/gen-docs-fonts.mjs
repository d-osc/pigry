// Writes src/extensions/docs/docsFonts.ts: how tall a line with single spacing is in Word for each font family.
// Word measures a line by the larger of the font's hhea height (ascent + descent + line gap) and its Windows height
// (usWinAscent + usWinDescent) over the em, so the numbers come from the font files themselves.
// Usage: node scripts/gen-docs-fonts.mjs [font directory ...]   (default: the Windows and the user's font folders)
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dirs = process.argv.slice(2).length ? process.argv.slice(2) : [join(process.env.WINDIR ?? 'C:\\Windows', 'Fonts'), join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'Windows', 'Fonts')];
const SLOTS = ['Regular', 'Bold', 'Italic', 'Bold Italic'];
const SKIP = /^(wingdings|webdings|marlett|ms outlook|bookshelf symbol|bookshelf symbol 2|bookshelf symbol 3|mt extra|symbol|segoe ui emblem|segoe mdl2 assets|segoe fluent icons|holoLens mdl2 assets)$/i;

/** The tables of one font in a file (a .ttc holds several). */
function tables(buf, base) {
  const count = buf.readUInt16BE(base + 4);
  const out = new Map();
  for (let i = 0; i < count; i++) {
    const at = base + 12 + 16 * i;
    if (at + 16 > buf.length) break;
    out.set(buf.toString('latin1', at, at + 4), buf.readUInt32BE(at + 8));
  }
  return out;
}

/** Family, subfamily and line height of every font in a file. */
function fontsIn(file) {
  let buf;
  try { buf = readFileSync(file); } catch { return []; }
  if (buf.length < 12 || !/\.(ttf|otf|ttc)$/i.test(file)) return [];
  const bases = buf.toString('latin1', 0, 4) === 'ttcf' ? Array.from({ length: Math.min(buf.readUInt32BE(8), 12) }, (_, i) => buf.readUInt32BE(12 + 4 * i)) : [0];
  const out = [];
  for (const base of bases) {
    const t = tables(buf, base);
    if (!['head', 'hhea', 'OS/2', 'name'].every((k) => t.has(k))) continue;
    const upem = buf.readUInt16BE(t.get('head') + 18);
    const hhea = t.get('hhea');
    const tall = (buf.readInt16BE(hhea + 4) - buf.readInt16BE(hhea + 6) + buf.readInt16BE(hhea + 8)) / upem;
    const os2 = t.get('OS/2');
    const windows = (buf.readUInt16BE(os2 + 74) + buf.readUInt16BE(os2 + 76)) / upem;
    if (!(upem > 0) || !(tall > 0) || !(windows > 0)) continue;
    const line = Math.round(Math.min(3, Math.max(0.5, Math.max(tall, windows))) * 1000) / 1000;
    const name = t.get('name');
    const count = buf.readUInt16BE(name + 2), strings = name + buf.readUInt16BE(name + 4);
    const names = new Map();
    for (let i = 0; i < count; i++) {
      const at = name + 6 + 12 * i;
      const platform = buf.readUInt16BE(at), language = buf.readUInt16BE(at + 4), id = buf.readUInt16BE(at + 6);
      const length = buf.readUInt16BE(at + 8), offset = buf.readUInt16BE(at + 10);
      if (platform === 3 && language === 0x409) names.set(id, buf.subarray(strings + offset, strings + offset + length).swap16().toString('utf16le'));
      else if (platform === 1 && language === 0 && !names.has(id)) names.set(id, buf.toString('latin1', strings + offset, strings + offset + length));
    }
    const family = names.get(1), sub = names.get(2) ?? '';
    if (!family || SKIP.test(family)) continue;
    // A face whose subfamily is "Regular" under its own name ("Arial Black", "Segoe UI Semibold") is a family of its own.
    const split = !SLOTS.includes(sub);
    out.push({ family: (split ? family : family).trim(), slot: split ? 0 : SLOTS.indexOf(sub), line });
  }
  return out;
}

const families = new Map();
for (const dir of dirs) {
  let files = [];
  try { files = readdirSync(dir); } catch { continue; }
  for (const f of files) {
    const file = join(dir, f);
    try { if (!statSync(file).isFile()) continue; } catch { continue; }
    for (const { family, slot, line } of fontsIn(file)) {
      if (slot < 0) continue;
      const slots = families.get(family.toLowerCase()) ?? [undefined, undefined, undefined, undefined];
      slots[slot] = slots[slot] === undefined ? line : Math.max(slots[slot], line);
      families.set(family.toLowerCase(), slots);
    }
  }
}
const entries = [...families.entries()].filter(([, slots]) => slots[0] !== undefined).sort(([a], [b]) => a.localeCompare(b));
const value = (slots) => (slots.every((v) => v === slots[0] || v === undefined) ? String(slots[0]) : `[${slots.map((v) => v ?? slots[0]).join(', ')}]`);
const quote = (name) => (/'/.test(name) ? `"${name}"` : `'${name}'`);
const lines = entries.map(([name, slots]) => `  ${quote(name)}: ${value(slots)},`);
const source = `/** How tall a line with single spacing is in Word, as a multiple of the font size, for each font family: the larger of
 * the font's hhea height (ascent + descent + line gap) and its Windows height (usWinAscent + usWinDescent) over the em.
 * A list holds regular, bold, italic and bold italic; families that are not listed get 1.2.
 * Generated from the font files of Windows by scripts/gen-docs-fonts.mjs — run it again rather than editing by hand. */
export const WORD_LINE: Record<string, number | readonly number[]> = {
${lines.join('\n')}
};
/** The line height of a font; 1.2 for a family that is not listed (Word substitutes a missing font anyway). */
export function wordLine(font: string | undefined, bold?: boolean, italic?: boolean): number {
  const entry = WORD_LINE[(font ?? '').trim().toLowerCase()];
  if (typeof entry === 'number') return entry;
  return entry?.[bold ? (italic ? 3 : 1) : italic ? 2 : 0] ?? 1.2;
}
`;
const target = new URL('../src/extensions/docs/docsFonts.ts', import.meta.url);
writeFileSync(target, source);
console.log(`${entries.length} families, ${Buffer.byteLength(source)} bytes`);
