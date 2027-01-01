// Khoá có tiền tố rõ mà bị ngắt bởi khoảng trắng hay xuống dòng (chữ tự xuống dòng ở terminal, trong JSON thì là `\n`), cho bộ che secret
// (`redact.ts`). Từ tiền tố, đi qua từng mảnh chữ liền sau và chỉ nhận những mảnh trông như phần ngẫu nhiên của khoá.

import { type Kind, KINDS, looksReal, readsAsText } from './redact-split-kinds.ts';

/** Một khoảng trắng, hay dấu xuống dòng viết thoát trong JSON. Giữa hai mảnh có tối đa `GAP_MAX` cái. */
const GAP = '(?:\\s|\\\\{1,4}[nrt])';
const GAP_MAX = 200;
const GAPS = `${GAP}{0,${GAP_MAX}}`;

const leadOf = (k: Kind): string => `(${k.lead.join(GAPS)})`;
/** Tiền tố bất kỳ; nhóm thứ n là loại thứ n. `LEAD_AT_WORD`: đứng đầu một từ, để `through p_x` không thành tiền tố. */
const ANY_LEAD = KINDS.map(leadOf).join('|');
const LEAD_AT_WORD = new RegExp(`(?<![A-Za-z0-9])(?:${ANY_LEAD})`, 'g');
const LEAD_HERE = new RegExp(ANY_LEAD, 'y');
/** Tiền tố đang viết dở ở cuối chữ. */
const LEAD_PARTIAL = new RegExp(`(?<![A-Za-z0-9])(?:${KINDS.map((k) => k.lead.reduceRight((rest, c) => `${c}${GAPS}${rest === '' ? '' : `(?:${rest})?`}`, '')).join('|')})\\\\{0,4}$`);
const LEAD_PARTIAL_MAX = 2_400;

const GAPS_HERE = new RegExp(GAPS, 'y');
/** Sau đây còn có thể là khoảng trắng: chữ dừng giữa chừng dấu `\n` viết thoát. */
const GAP_PARTIAL = /^\\{1,4}$/;
/** Mảnh dài hơn cả khoá thì không đọc hết: chữ liền sau sẽ cho biết nó không phải một mảnh. */
const BODY_HERE = new Map(KINDS.map((k) => [k, new RegExp(`[${k.body}]{1,${k.full + 1}}`, 'y')]));

/** Mảnh ngắn hơn chừng này không nói lên gì. */
const SHORT = 3;
/** Loại không biết trước độ dài: gặp chừng này chữ thường liền nhau thì khoá đã hết. */
const WORDS_MAX = 16;
interface Walk {
  start: number;
  /** Cuối khoá; null = không phải khoá bị ngắt. */
  end: number | null;
  /** Chữ từ sau đây không ảnh hưởng tới kết quả. `open`: hết chữ mà chưa biết, chữ viết tiếp có thể đổi kết quả. */
  reach: number;
  open: boolean;
  /** Chỗ có thể là đầu khoá khác dính liền với khoá này. */
  next: number[];
}

/** Ký tự cuối của tiền tố cũng là ký tự của phần sau tiền tố: tiền tố nằm giữa chữ có thể chỉ là tình cờ. */
const holdsLeads = (k: Kind): boolean => /_-$/.test(k.body);

/** Những chỗ trong mảnh `[from, to)` có thể là đầu một khoá khác dính liền. `left`: số ký tự còn thiếu của khoá đang đọc, nếu biết chắc. */
function gluedIn(s: string, from: number, to: number, left: number | null): number[] {
  const out: number[] = [];
  for (let i = from; i < to; i += 1) {
    LEAD_HERE.lastIndex = i;
    // `eyJ` và `AKIA` chỉ gồm chữ nên dễ tình cờ nằm trong phần ngẫu nhiên: chỉ tính khi đứng đúng chỗ khoá đang đọc kết thúc.
    if (LEAD_HERE.test(s) && (i - from === left || !/[a-z]/i.test(s[LEAD_HERE.lastIndex - 1] ?? ''))) out.push(i);
  }
  return out;
}

/** Đi từ sau tiền tố (`at`), từng mảnh một, tới khi đủ dài hay gặp thứ không thuộc khoá. */
function walk(s: string, start: number, leadEnd: number, k: Kind): Walk {
  const bodyHere = BODY_HERE.get(k) ?? /$^/y;
  const w: Walk = { start, end: null, reach: start, open: false, next: [] };
  let split = /[\s\\]/.test(s.slice(start, leadEnd)); // đã qua chỗ ngắt nào chưa
  let body = '';
  let words = 0; // số ký tự của các mảnh trông như chữ thường
  let idle = 0; // … tính từ mảnh ngẫu nhiên gần nhất
  let complete = false; // đã có lúc dài đúng một cỡ hay gặp: từ đó chữ thường là chữ của câu
  let kept: { end: number; body: number; words: number; split: boolean; fits: boolean } | null = null;
  for (let at = leadEnd, first = true; ; first = false) {
    GAPS_HERE.lastIndex = at;
    GAPS_HERE.test(s);
    const from = Math.max(at, GAPS_HERE.lastIndex);
    bodyHere.lastIndex = from;
    w.open = from === s.length || GAP_PARTIAL.test(s.slice(from, from + 5));
    if (!bodyHere.test(s)) break;
    LEAD_HERE.lastIndex = from;
    if (!first && !body.endsWith('.') && LEAD_HERE.test(s)) {
      w.reach = LEAD_HERE.lastIndex; // tới lượt khoá khác
      break;
    }
    const left = k.full - body.length;
    const glued = gluedIn(s, from, bodyHere.lastIndex, k.exact ? left : null);
    w.next.push(...glued);
    const cut = holdsLeads(k) ? undefined : glued[0];
    const to = cut ?? bodyHere.lastIndex;
    w.open = to === s.length;
    const part = s.slice(from, to);
    const word = part.length >= SHORT && readsAsText(k, part, complete);
    const after = cut === undefined ? s.slice(to, to + 2) : '';
    // Mảnh là đầu của một từ có dấu hay một tên (`ngu` + `ồn`, `foo_bar`).
    if (!first && /^[\p{L}\p{N}_]/u.test(after)) break;
    split ||= from > at;
    body += part;
    if (word) words += part.length;
    idle = word ? idle + part.length : 0;
    const random = part.length >= SHORT && !word;
    const fits: boolean = !complete && (k.exact ? body.length === k.full : k.usual?.includes(body.length) === true);
    complete ||= fits;
    if (first || random || fits) kept = { end: to, body: body.length, words, split, fits };
    if (cut !== undefined) {
      LEAD_HERE.lastIndex = cut;
      LEAD_HERE.test(s);
      w.reach = LEAD_HERE.lastIndex;
      break;
    }
    if (body.length >= k.full || (fits && body.length >= Math.max(...(k.usual ?? []))) || (k.parts !== undefined && body.split('.').length > k.parts) || (!k.exact && idle >= WORDS_MAX)) break;
    at = to;
  }
  w.reach = Math.max(w.reach, kept?.end ?? 0);
  if (kept?.split) {
    if (looksReal(k, body.slice(0, kept.body), kept.words, kept.fits)) w.end = kept.end;
  }
  return w;
}

function* walks(s: string): Generator<Walk> {
  const done = new Set<number>();
  LEAD_AT_WORD.lastIndex = 0;
  for (let m = LEAD_AT_WORD.exec(s); m; m = LEAD_AT_WORD.exec(s)) {
    const resume = m.index + m[0].length;
    const starts = [m.index];
    for (let at = starts.pop(); at !== undefined; at = starts.pop()) {
      if (done.has(at)) continue;
      done.add(at);
      LEAD_HERE.lastIndex = at;
      const hit = LEAD_HERE.exec(s);
      const k = KINDS[(hit?.findIndex((g, i) => i > 0 && g !== undefined) ?? 0) - 1];
      if (!hit || !k) continue;
      const w = walk(s, at, at + hit[0].length, k);
      starts.push(...w.next);
      yield w;
    }
    LEAD_AT_WORD.lastIndex = resume;
  }
}

/** Các khoá bị ngắt trong `s`, kể cả khoảng trắng nằm giữa. Khoá liền một mạch do mẫu của `redact.ts` lo. */
export function splitKeys(s: string): [start: number, end: number][] {
  return [...walks(s)].flatMap((w) => (w.end === null ? [] : [[w.start, w.end] as [number, number]]));
}

/**
 * Chữ đang viết dở: lùi `cut` ra khỏi mọi khoá mà chữ trước `cut` chưa đủ để biết có bị ngắt hay không. `snap` đưa một vị trí về ranh giới chữ gần
 * nhất phía trước.
 */
export function splitSafeCut(raw: string, cut: number, snap: (at: number) => number): number {
  const tail = Math.max(0, raw.length - LEAD_PARTIAL_MAX);
  const partial = LEAD_PARTIAL.exec(raw.slice(tail));
  let safe = partial && tail + partial.index < cut ? snap(tail + partial.index) : cut;
  // Từ khoá cuối lùi lên: `safe` chỉ giảm nên khoá đã qua không cần xem lại.
  for (const w of [...walks(raw)].sort((a, b) => b.start - a.start)) if (w.start < safe && (w.open || w.reach > safe)) safe = snap(w.start);
  return safe;
}
