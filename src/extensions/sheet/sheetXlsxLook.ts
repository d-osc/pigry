/** The look of an .xlsx file that SheetJS Community does not read: cell fonts, fills, borders and alignment from
 * styles.xml (with the theme and the legacy palette), cells that carry only a style, column and row styles, frozen
 * panes, gridlines, tab colours, data validation, conditional formats and the filter range. */
import { Package, attr, colorTheme, excelThemeColor, excelTint, flag, hex6, indexedColor, isIndexedColor, kid, kids, num, type ColorTheme, type XEl } from '../../lib/ooxml.ts';
import { addr, parseAddr, parseRect, quoteSheet, rectText } from './formula.ts';
import type { Cell, CellFmt, CondFormat, CondStyle, Sheet, Validation } from './sheet.ts';

/** Number formats with a built-in id; 164 and up are the file's own (numFmts). */
const BUILTIN_FORMATS: Record<number, string> = {
  1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??', 14: 'mm-dd-yy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM',
  19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'm/d/yy h:mm', 37: '#,##0 ;(#,##0)', 38: '#,##0 ;[Red](#,##0)', 39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;[Red](#,##0.00)', 45: 'mm:ss',
  46: '[h]:mm:ss', 47: 'mmss.0', 48: '##0.0E+0', 49: '@',
};
/** Excel's line styles by how they draw: dashes, dots, or a solid line of a weight. */
const LINE_DOTS = new Set(['dotted', 'dottedHeavy', 'dashDotDot', 'mediumDashDotDot']);
const LINE_DASHES = new Set(['dashed', 'mediumDashed', 'dashDot', 'mediumDashDot', 'slantDashDot']);
const LINE_WEIGHT: Record<string, string> = { hair: 'solid', thin: 'solid', medium: 'medium', thick: 'thick', double: 'double' };

interface Font { name?: string; size?: number; b?: boolean; i?: boolean; u?: boolean; s?: boolean; color?: string }

export interface XlsxLook {
  theme: ColorTheme | null;
  /** The format of every cellXfs entry; null when it is the plain default. */
  fmts: (CellFmt | null)[];
  /** The conditional styles of the dxf list. */
  dxfs: (CondStyle | null)[];
}
export interface XlsxFile {
  pkg: Package;
  look: XlsxLook;
  /** The worksheet parts in the order of workbook.xml. */
  sheets: (XEl | null)[];
}

/** The colour of a `<color rgb indexed theme tint auto>` element of a cell style; null for "automatic". */
function xlsxColor(el: XEl | null, theme: ColorTheme | null): string | null {
  if (!el) return null;
  const rgb = hex6(attr(el, 'rgb'));
  if (rgb) return rgb;
  const indexed = attr(el, 'indexed');
  // 64 and 65 are "the system foreground / background": automatic.
  if (indexed && indexed !== '64' && indexed !== '65' && isIndexedColor(Number(indexed))) return indexedColor(Number(indexed));
  const themeIndex = attr(el, 'theme');
  if (themeIndex) {
    const base = excelThemeColor(theme, Number(themeIndex));
    const tint = Number(attr(el, 'tint', '0'));
    return base ? (tint ? excelTint(base, tint) : base) : null;
  }
  return null;
}
const sides = (border: XEl | null, theme: ColorTheme | null): (string | undefined)[] => (border ? ['top', 'bottom', 'left', 'right'].map((side) => {
  const edge = kid(border, side);
  const style = attr(edge, 'style');
  if (!edge || !style || style === 'none') return undefined;
  const color = xlsxColor(kid(edge, 'color'), theme) ?? '#000000';
  const weight = LINE_DOTS.has(style) ? 'dotted' : LINE_DASHES.has(style) ? 'dashed' : LINE_WEIGHT[style] ?? 'solid';
  return `${weight} ${color}`;
}) : [undefined, undefined, undefined, undefined]);
const visible = (f: CellFmt): boolean => !!(f.fill || f.color || f.bt || f.bb || f.bl || f.br || f.b || f.i || f.u || f.s);

/** styles.xml and the worksheet parts of an .xlsx file; null for a file that is not a ZIP package (.xls, .ods), which
 * SheetJS reads by itself. */
export function readXlsxLook(bytes: Uint8Array): XlsxFile | null {
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) return null;
  const pkg = Package.open(bytes);
  const book = pkg.xml('xl/workbook.xml');
  if (!book) return null;
  const stylesPart = pkg.related('xl/workbook.xml', 'styles') ?? 'xl/styles.xml';
  const styles = pkg.xml(stylesPart);
  if (!styles) return null;
  const themePart = pkg.related('xl/workbook.xml', 'theme') ?? 'xl/theme/theme1.xml';
  const theme = colorTheme(pkg.xml(themePart));

  const formats = new Map<number, string>();
  for (const f of kids(kid(styles, 'numFmts'), 'numFmt')) formats.set(num(f, 'numFmtId', -1), attr(f, 'formatCode'));
  const fonts: Font[] = kids(kid(styles, 'fonts'), 'font').map((f) => ({
    name: attr(kid(f, 'name'), 'val') || undefined,
    size: kid(f, 'sz') ? num(kid(f, 'sz'), 'val', 11) : undefined,
    b: !!kid(f, 'b') && attr(kid(f, 'b'), 'val', 'true') !== '0', i: !!kid(f, 'i') && attr(kid(f, 'i'), 'val', 'true') !== '0',
    u: !!kid(f, 'u') && attr(kid(f, 'u'), 'val', 'single') !== 'none', s: !!kid(f, 'strike') && attr(kid(f, 'strike'), 'val', 'true') !== '0',
    color: xlsxColor(kid(f, 'color'), theme) ?? undefined,
  }));
  const fills: (string | null)[] = kids(kid(styles, 'fills'), 'fill').map((fill) => {
    const pattern = kid(fill, 'patternFill');
    if (!pattern) {
      // A gradient: the colour in the middle of its stops stands in for it.
      const stops = kids(kid(fill, 'gradientFill'), 'stop');
      const colors = stops.map((st) => xlsxColor(kid(st, 'color'), theme)).filter((c): c is string => !!c);
      return colors.length ? colors[Math.floor(colors.length / 2)] : null;
    }
    if (attr(pattern, 'patternType') !== 'solid') return null;
    return xlsxColor(kid(pattern, 'fgColor'), theme) ?? xlsxColor(kid(pattern, 'bgColor'), theme);
  });
  const borders: XEl[] = kids(kid(styles, 'borders'), 'border');
  const fmts: (CellFmt | null)[] = kids(kid(styles, 'cellXfs'), 'xf').map((xf) => {
    const font = fonts[num(xf, 'fontId')] ?? fonts[0] ?? {};
    const fill = fills[num(xf, 'fillId')] ?? null;
    const [top, bottom, left, right] = sides(borders[num(xf, 'borderId')] ?? null, theme);
    const nfId = num(xf, 'numFmtId');
    const nf = nfId ? formats.get(nfId) ?? BUILTIN_FORMATS[nfId] ?? null : null;
    const align = kid(xf, 'alignment');
    const horizontal = attr(align, 'horizontal');
    const vertical = attr(align, 'vertical');
    const rotation = num(align, 'textRotation', 0);
    const out: CellFmt = {};
    // Arial 10 is the grid's own font.
    const plain = font.name === 'Arial' && font.size === 10;
    if (font.name && !plain) out.ff = font.name;
    if (font.size && !plain) out.fs = font.size;
    for (const k of ['b', 'i', 'u', 's'] as const) if (font[k]) out[k] = true;
    // Black text is the grid's own text colour.
    if (font.color && font.color !== '#000000') out.color = font.color;
    if (fill) out.fill = fill;
    if (top) out.bt = top;
    if (bottom) out.bb = bottom;
    if (left) out.bl = left;
    if (right) out.br = right;
    if (nf && nf !== 'General') out.nf = nf;
    if (horizontal === 'left' || horizontal === 'right' || horizontal === 'center' || horizontal === 'centerContinuous') out.ha = horizontal === 'centerContinuous' ? 'center' : horizontal;
    if (vertical === 'top' || vertical === 'center') out.va = vertical === 'center' ? 'middle' : 'top';
    if (flag(align, 'wrapText')) out.wrap = 'wrap';
    else if (flag(align, 'shrinkToFit')) out.wrap = 'clip';
    // Excel turns text counter-clockwise from 0 to 90, clockwise from 91 to 180 (the angle less 90), and stacks it at 255.
    if (rotation === 255) out.rot = -90;
    else if (rotation >= 91 && rotation <= 180) out.rot = -(rotation - 90);
    else if (rotation > 0 && rotation <= 90) out.rot = rotation;
    return Object.keys(out).length ? out : null;
  });
  const dxfs: (CondStyle | null)[] = kids(kid(styles, 'dxfs'), 'dxf').map((dxf) => {
    const out: CondStyle = {};
    const font = kid(dxf, 'font');
    for (const [tag, key] of [['b', 'b'], ['i', 'i'], ['u', 'u'], ['strike', 's']] as const) if (kid(font, tag) && attr(kid(font, tag), 'val', 'true') !== '0') out[key] = true;
    const color = xlsxColor(kid(font, 'color'), theme);
    if (color) out.color = color;
    const pattern = kid(kid(dxf, 'fill'), 'patternFill');
    // In a conditional fill Excel names the colour as the pattern's background.
    const fill = xlsxColor(kid(pattern, attr(pattern, 'patternType') === 'solid' ? 'fgColor' : 'bgColor'), theme) ?? xlsxColor(kid(pattern, 'fgColor'), theme);
    if (fill) out.fill = fill;
    return Object.keys(out).length ? out : null;
  });

  const sheets: (XEl | null)[] = [];
  for (const sheet of kids(kid(book, 'sheets'), 'sheet')) {
    const id = attr(sheet, 'id', attr(sheet, 'r:id'));
    const part = pkg.target('xl/workbook.xml', id) ?? `xl/worksheets/sheet${sheets.length + 1}.xml`;
    sheets.push(pkg.has(part) ? pkg.xml(part) : null);
  }
  return { pkg, look: { theme, fmts, dxfs }, sheets };
}

/* ---------------- validation and conditional formats ---------------- */

const text = (el: XEl | null): string => (el ? el.t.trim() : '');
/** The items of a list validation: `"To do, Done"` or `TRUE,FALSE`. */
function literalList(formula: string): string[] | null {
  if (!formula) return null;
  // Excel wraps a literal list formula in one pair of quotes ("Open,Done"): unwrap that outer string literal first.
  const src = formula.startsWith('"') && formula.endsWith('"') && formula.length >= 2 && !formula.slice(1, -1).includes('","')
    ? formula.slice(1, -1).replace(/""/g, '"')
    : formula;
  const items: string[] = [];
  let cur = '', quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch !== '"') { if (ch === ',' && !quoted) { items.push(cur); cur = ''; } else cur += ch; continue; }
    // Two quotes in a row inside an item are one quote.
    if (quoted && src[i + 1] === '"') { cur += '"'; i++; } else quoted = !quoted;
  }
  items.push(cur);
  return items.map((item) => item.trim()).filter(Boolean);
}
/** What a conditional rule compares with: a number, a text in quotes, TRUE / FALSE, or the value of the cell it names. */
function literal(formula: string, cells: Sheet['cells']): string | number | null {
  if (/^-?\d+(?:\.\d+)?(?:E[+-]?\d+)?$/i.test(formula)) return Number(formula);
  if (formula === 'TRUE' || formula === 'FALSE') return formula;
  if (formula.startsWith('"') && formula.endsWith('"') && formula.length > 1) return formula.slice(1, -1).replace(/""/g, '"');
  const cell: Cell | undefined = cells[formula.replace(/\$/g, '').toUpperCase()];
  return cell && (typeof cell.v === 'number' || typeof cell.v === 'string') ? cell.v : null;
}
const OPERATORS: Record<string, Validation['op'] & CondFormat['type']> = { between: 'between', notBetween: 'not_between', equal: 'eq', notEqual: 'neq', lessThan: 'lt', lessThanOrEqual: 'lte', greaterThan: 'gt', greaterThanOrEqual: 'gte' };
const CONDITIONS: Record<string, CondFormat['type']> = {
  greaterThan: 'gt', greaterThanOrEqual: 'gte', lessThan: 'lt', lessThanOrEqual: 'lte', equal: 'eq', notEqual: 'neq', between: 'between', notBetween: 'not_between',
  containsText: 'contains', notContainsText: 'not_contains', beginsWith: 'starts', endsWith: 'ends', containsBlanks: 'empty', notContainsBlanks: 'not_empty', containsErrors: 'error',
};

/** `<dataValidations>` as the model's rules (one per rectangle when a rule names several). */
function validations(root: XEl, sheet: Sheet, tag: string): Validation[] {
  const out: Validation[] = [];
  for (const dv of kids(kid(root, 'dataValidations'), 'dataValidation')) {
    const type = attr(dv, 'type');
    const f1 = text(kid(dv, 'formula1')), f2 = text(kid(dv, 'formula2'));
    const op = attr(dv, 'operator');
    const prompt = text(kid(dv, 'prompt'));
    let made: Omit<Validation, 'id' | 'range'> | null = null;
    const strict = attr(dv, 'showErrorMessage') !== '0';
    if (type === 'list') {
      // Either a literal list, or the cell range the items are read from.
      const items = literalList(f1);
      const isRange = f1.includes('!') || /^\$?[A-Z]{1,3}\$?\d+(:\$?[A-Z]{1,3}\$?\d+)?$/.test(f1);
      made = isRange
        ? { type: 'range', source: `${f1.includes('!') ? '' : `${quoteSheet(sheet.name)}!`}${f1.replace(/\$/g, '')}`, strict }
        : items?.length ? { type: 'list', values: items, strict } : null;
    } else if (type === 'whole' || type === 'decimal' || type === 'date' || type === 'time' || type === 'textLength') {
      const kind = type === 'whole' || type === 'decimal' ? 'number' : type === 'textLength' ? 'text_length' : 'date';
      const a = f1 === '' ? NaN : Number(f1), b = f2 === '' ? NaN : Number(f2);
      const low = Number.isFinite(a) ? a : undefined, high = Number.isFinite(b) ? b : undefined;
      if (low !== undefined || high !== undefined) made = { type: kind, op: OPERATORS[op] ?? 'between', ...(low !== undefined ? { min: low } : {}), ...(high !== undefined ? { max: high } : {}), strict };
    } else if (type === 'custom' && f1) made = { type: 'custom', formula: f1.startsWith('=') ? f1.slice(1) : f1, strict };
    if (!made) continue;
    if (prompt) made.help = prompt;
    for (const token of attr(dv, 'sqref').split(/\s+/)) {
      const rect = parseRect(token);
      if (rect) out.push({ id: `${tag}v${out.length + 1}`, range: rectText(rect), ...made });
    }
  }
  return out;
}

/** `<conditionalFormatting>` blocks as the model's rules, the most important first (Excel's `priority`, 1 first). */
function condFormats(root: XEl, sheet: Sheet, tag: string, look: XlsxLook): CondFormat[] {
  const out: { priority: number; cf: CondFormat }[] = [];
  for (const block of kids(root, 'conditionalFormatting')) {
    for (const rule of kids(block, 'cfRule')) {
      const type = attr(rule, 'type');
      const style = look.dxfs[num(rule, 'dxfId', -1)] ?? undefined;
      const formulas = kids(rule, 'formula');
      const f1 = text(formulas[0]), f2 = text(formulas[1]);
      const cf: CondFormat = { id: '', range: '', type: 'gt', ...(style ? { style } : {}) };
      if (type === 'cellIs') {
        if (!OPERATORS[attr(rule, 'operator')]) continue;
        cf.type = OPERATORS[attr(rule, 'operator')];
        const a = literal(f1, sheet.cells);
        if (a === null) continue;
        cf.value = a;
        if (cf.type === 'between' || cf.type === 'not_between') { const b = literal(f2, sheet.cells); if (b === null) continue; cf.value2 = b; }
      } else if (type === 'expression') {
        if (!f1) continue;
        cf.type = 'formula';
        cf.value = f1.startsWith('=') ? f1 : `=${f1}`;
      } else if (CONDITIONS[type]) {
        cf.type = CONDITIONS[type];
        // The text rules also carry their text as an attribute.
        if (/Text$|With$/.test(type)) cf.value = attr(rule, 'text');
      } else if (type === 'colorScale') {
        cf.type = 'scale';
        cf.colors = kids(kid(rule, 'colorScale'), 'color').map((c) => xlsxColor(c, look.theme) ?? '#000000');
        if (cf.colors.length < 2) continue;
      } else if (type === 'top10') {
        cf.type = flag(rule, 'bottom') ? 'bottom' : 'top';
        cf.n = Math.max(1, Math.round(num(rule, 'rank', 10)));
        if (flag(rule, 'percent')) cf.percent = true;
      } else if (type === 'aboveAverage' || type === 'belowAverage') {
        // "aboveAverage=0" on an aboveAverage rule makes it a below rule; the standard-deviation variants have no counterpart.
        if (flag(rule, 'stdDev')) continue;
        cf.type = type === 'belowAverage' || attr(rule, 'aboveAverage', '1') === '0' ? 'below_avg' : 'above_avg';
      } else if (type === 'uniqueValues' || type === 'duplicateValues') {
        cf.type = type === 'uniqueValues' ? 'unique' : 'duplicate';
      } else continue; // data bars, icon sets and time periods
      for (const token of attr(block, 'sqref').split(/\s+/)) {
        const rect = parseRect(token);
        if (rect) out.push({ priority: num(rule, 'priority', 1e9), cf: { ...cf, id: `${tag}c${out.length + 1}`, range: rectText(rect) } });
      }
    }
  }
  out.sort((a, b) => a.priority - b.priority);
  return out.map((x) => x.cf);
}

/* ---------------- applying it to a sheet ---------------- */

/** Style-only cells the importer may add for column and row formats. */
const MAX_IMPLICIT = 40_000;

/** Carries the look of a worksheet part over to the imported sheet: cell styles, the freeze line, gridlines, tab colour,
 * filter range, validations and conditional formats. */
export function applyXlsxLook(sheet: Sheet, root: XEl, look: XlsxLook, tag: string): void {
  const { fmts } = look;
  const view = kid(kid(root, 'sheetViews'), 'sheetView');
  const pane = kid(view, 'pane');
  if (pane && attr(pane, 'state', 'frozen') === 'frozen') {
    sheet.frozenRows = Math.max(0, Math.min(50, num(pane, 'ySplit')));
    sheet.frozenCols = Math.max(0, Math.min(20, num(pane, 'xSplit')));
  }
  if (attr(view, 'showGridLines') === '0') sheet.gridlines = false;
  const tab = kid(kid(root, 'sheetPr'), 'tabColor');
  const tabColor = xlsxColor(tab, look.theme);
  if (tabColor) sheet.color = tabColor;

  // Cells: the style named on the cell, falling back to the first cellXfs entry.
  const data = kid(root, 'sheetData');
  const rows = kids(data, 'row');
  const styled = new Set<string>();
  let lastRow = -1, lastCol = -1;
  for (const row of rows) {
    for (const c of kids(row, 'c')) {
      const p = parseAddr(attr(c, 'r').toUpperCase());
      if (!p) continue;
      lastRow = Math.max(lastRow, p.r);
      lastCol = Math.max(lastCol, p.c);
      const fmt = fmts[num(c, 's')] ?? fmts[0];
      if (!fmt) continue;
      const key = addr(p.r, p.c);
      const cell = (sheet.cells[key] ??= {});
      cell.s = { ...(cell.s ?? {}), ...fmt };
      styled.add(key);
    }
  }
  // A column or a row formatted as a whole (the user selected it in Excel) styles its empty cells too.
  const dimension = parseRect(attr(kid(root, 'dimension'), 'ref'));
  const bottom = dimension ? Math.min(dimension.r2, lastRow + 50) : lastRow;
  const right = dimension ? Math.min(dimension.c2, Math.max(lastCol, 0) + 2) : lastCol;
  let added = 0;
  const fill = (r1: number, r2: number, c1: number, c2: number, xf: number): void => {
    const fmt = fmts[xf];
    if (!fmt || !visible(fmt)) return;
    for (let r = Math.max(0, r1); r <= Math.min(r2, bottom); r++) for (let c = Math.max(0, c1); c <= Math.min(c2, right); c++) {
      const key = addr(r, c);
      if (styled.has(key) || added >= MAX_IMPLICIT) continue;
      added++;
      sheet.cells[key] = { ...(sheet.cells[key] ?? {}), s: { ...(sheet.cells[key]?.s ?? {}), ...fmt } };
    }
  };
  for (const col of kids(kid(root, 'cols'), 'col')) if (attr(col, 'style')) fill(0, bottom, num(col, 'min') - 1, num(col, 'max', 1) - 1, num(col, 'style'));
  for (const row of rows) if (attr(row, 's') && flag(row, 'customFormat')) fill(num(row, 'r') - 1, num(row, 'r') - 1, 0, right, num(row, 's'));

  const filter = attr(kid(root, 'autoFilter'), 'ref');
  const filterRect = filter ? parseRect(filter) : null;
  if (filterRect) sheet.filter = { range: rectText(filterRect), hidden: {}, cond: {} };
  sheet.validations.push(...validations(root, sheet, tag));
  sheet.condFormats.push(...condFormats(root, sheet, tag, look));
}
