/* Small deterministic helpers for dates, rupiah and number parsing in Indonesian text. */

export const MONTHS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

const MONTH_INDEX: Record<string, number> = {
  januari: 1, jan: 1, februari: 2, feb: 2, maret: 3, mar: 3, april: 4, apr: 4, mei: 5, juni: 6, jun: 6, juli: 7, jul: 7,
  agustus: 8, agu: 8, agt: 8, ags: 8, september: 9, sep: 9, sept: 9, oktober: 10, okt: 10, november: 11, nov: 11, desember: 12, des: 12,
};

export function isIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 0 = Sunday, 1 = Monday ... */
export function dayOfWeek(iso: string): number {
  return new Date(`${iso}T00:00:00Z`).getUTCDay();
}

export function formatIdr(n: number): string {
  return `Rp${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`;
}

export function fmtDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[(m ?? 1) - 1]} ${y}`;
}

export interface Found<T> {
  value: T;
  raw: string;
  start: number;
  end: number;
}

const PRICE_RE = /Rp\.?\s*(\d[\d.,]*)(?:\s*(rb|ribu|k|jt|juta)\b)?|(?<![\w.,])(\d+(?:[.,]\d+)?)\s?(rb|ribu|k|jt|juta)\b|(?<![\w.,])(\d[\d.,]*)\s?rupiah\b/gi;

function multiplier(suffix: string | undefined): number {
  if (!suffix) return 1;
  const s = suffix.toLowerCase();
  return s === "jt" || s === "juta" ? 1_000_000 : 1_000;
}

function plainAmount(raw: string): number {
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(raw)) return Number(raw.replace(/[.,]/g, ""));
  if (/^\d+$/.test(raw)) return Number(raw);
  return Number(raw.replace(",", "."));
}

/** Money amounts in Indonesian styles: Rp1.200.000, Rp 1,2 jt, 35rb, 4.500 rupiah. */
export function parsePrices(text: string): Array<Found<number>> {
  const out: Array<Found<number>> = [];
  for (const m of text.matchAll(PRICE_RE)) {
    const start = m.index ?? 0;
    let raw = m[0];
    let value: number;
    if (m[1] !== undefined) {
      let num = m[1];
      if (!m[2]) {
        const trimmed = num.replace(/[.,]+$/, "");
        raw = raw.slice(0, raw.length - (num.length - trimmed.length));
        num = trimmed;
        value = plainAmount(num);
      } else {
        value = Math.round(Number(num.replace(",", ".")) * multiplier(m[2]));
      }
    } else if (m[3] !== undefined) {
      value = Math.round(Number(m[3].replace(",", ".")) * multiplier(m[4]));
    } else {
      value = plainAmount((m[5] ?? "").replace(/[.,]+$/, ""));
    }
    out.push({ value, raw, start, end: start + raw.length });
  }
  return out;
}

export function parsePercents(text: string): Array<Found<number>> {
  const out: Array<Found<number>> = [];
  for (const m of text.matchAll(/(\d+(?:[.,]\d+)?)\s?(?:%|persen\b)/gi)) {
    const start = m.index ?? 0;
    out.push({ value: Number((m[1] ?? "0").replace(",", ".")), raw: m[0], start, end: start + m[0].length });
  }
  return out;
}

export interface FoundDate {
  /** Full ISO date when the year is written, otherwise null. */
  iso: string | null;
  /** MM-DD, or null for an impossible month. */
  md: string | null;
  valid: boolean;
  raw: string;
  start: number;
  end: number;
}

const pad = (n: number) => String(n).padStart(2, "0");

function makeDate(day: number, month: number, year: number | null, raw: string, start: number): FoundDate {
  const monthOk = month >= 1 && month <= 12;
  const y = year ?? 2000;
  const probe = monthOk ? new Date(Date.UTC(y, month - 1, day)) : null;
  const valid = !!probe && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day;
  return {
    iso: year !== null && valid ? `${year}-${pad(month)}-${pad(day)}` : null,
    md: monthOk ? `${pad(month)}-${pad(day)}` : null,
    valid,
    raw,
    start,
    end: start + raw.length,
  };
}

/** Dates in the styles "21 Desember 2026", "21 Des", "2026-12-21", "21/12", "21/12/2026". */
export function parseDates(text: string): FoundDate[] {
  const out: FoundDate[] = [];
  const named = /\b(\d{1,2})\s+(januari|februari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember|jan|feb|mar|apr|jun|jul|agu|agt|ags|sept|sep|okt|nov|des)\b(?:\s+(\d{4})\b)?/gi;
  for (const m of text.matchAll(named)) out.push(makeDate(Number(m[1]), MONTH_INDEX[(m[2] ?? "").toLowerCase()] ?? 0, m[3] ? Number(m[3]) : null, m[0], m.index ?? 0));
  for (const m of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) out.push(makeDate(Number(m[3]), Number(m[2]), Number(m[1]), m[0], m.index ?? 0));
  for (const m of text.matchAll(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g)) {
    const y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : null;
    out.push(makeDate(Number(m[1]), Number(m[2]), y, m[0], m.index ?? 0));
  }
  return out;
}

/** Replace the given spans with spaces so later parsers do not see them twice. */
export function maskSpans(text: string, spans: Array<{ start: number; end: number }>): string {
  const chars = text.split("");
  for (const s of spans) for (let i = s.start; i < s.end && i < chars.length; i++) chars[i] = " ";
  return chars.join("");
}

/** Plain numbers left in the text once dates, prices and percents are taken out. */
export function extractNumbers(text: string): Array<Found<number>> {
  const masked = maskSpans(text, [...parseDates(text), ...parsePrices(text), ...parsePercents(text)]);
  const out: Array<Found<number>> = [];
  for (const m of masked.matchAll(/(?<![\w])\d+(?:[.,]\d+)*/g)) {
    const raw = m[0];
    const start = m.index ?? 0;
    out.push({ value: plainAmount(raw), raw, start, end: start + raw.length });
  }
  return out;
}

export function lc(s: string): string {
  return s.toLocaleLowerCase("id-ID");
}
