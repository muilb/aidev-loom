// Cách bộ che secret (`redact.ts`) thay chữ: một lượt che trả các chỗ thay; dò trên bản đã bỏ ký tự định dạng thì các chỗ thay được đưa
// về đúng vị trí trong bản gốc.
import { stripFormat } from './redact-format.ts';

/** Một chỗ thay: `[đầu, cuối)` của chữ đang che thành `text`. */
export type Span = readonly [start: number, end: number, text: string];
/** Một lượt che: các chỗ thay trong `s`, theo thứ tự, không chồng nhau. */
export type Pass = (s: string) => readonly Span[];

export function applySpans(s: string, spans: readonly Span[]): string {
  if (spans.length === 0) return s;
  const parts: string[] = [];
  let from = 0;
  for (const [start, end, text] of spans) {
    parts.push(s.slice(from, start), text);
    from = end;
  }
  parts.push(s.slice(from));
  return parts.join('');
}

/**
 * Chữ đang che và, với từng đơn vị UTF-16, vị trí của nó trong chữ ban đầu; -1 = chữ do lượt che viết vào.
 * `null`: chưa lượt nào thay gì, mỗi đơn vị ở đúng vị trí của nó.
 */
interface Tracked { s: string; at: Int32Array | null }

/** Một lượt che có ghi lại nguồn của từng đơn vị. Phần đầu giống nhau của chỗ khớp và chữ thay vào (`key: `, `Bearer `) giữ nguồn. */
function trackedPass(t: Tracked, spans: readonly Span[]): Tracked {
  if (spans.length === 0) return t;
  const { s } = t;
  const at = t.at ?? new Int32Array(s.length).map((_, i) => i);
  const out = applySpans(s, spans);
  const next = new Int32Array(out.length);
  let from = 0;
  let to = 0;
  for (const [start, end, rep] of spans) {
    next.set(at.subarray(from, start), to);
    to += start - from;
    let same = 0;
    while (same < rep.length && same < end - start && rep[same] === s[start + same]) same++;
    next.set(at.subarray(start, start + same), to);
    next.fill(-1, to + same, to + rep.length);
    to += rep.length;
    from = end;
  }
  next.set(at.subarray(from), to);
  return { s: out, at: next };
}

/** Các lượt che gộp lại thành các chỗ thay của chữ ban đầu (dài `length`): mỗi đoạn chữ ban đầu không còn, kèm chữ viết vào đó. */
function totalSpans({ s, at }: Tracked, length: number): Span[] {
  if (!at) return [];
  const spans: Span[] = [];
  let next = 0; // chữ ban đầu đang chờ
  let written = 0; // đầu đoạn chữ viết vào đang dở, trong `s`
  for (let i = 0; i <= s.length; i++) {
    const k = i < s.length ? (at[i] ?? -1) : length;
    if (k < 0) continue;
    if (k !== next || written < i) spans.push([next, k, s.slice(written, i)]);
    next = k + 1;
    written = i + 1;
  }
  return spans;
}

/**
 * Che theo `passes` trên bản đã bỏ ký tự định dạng, rồi thay ở bản gốc. Chữ không bị che giữ nguyên từng ký tự, kể cả U+200D của emoji
 * ghép và ký tự định dạng sát hai đầu chỗ che; chỉ ký tự định dạng nằm giữa chỗ bị che mới mất theo.
 */
export function redactIgnoringFormat(text: string, passes: readonly Pass[]): string {
  const { bare, pos } = stripFormat(text);
  const done = passes.reduce<Tracked>((t, pass) => trackedPass(t, pass(t.s)), { s: bare, at: null });
  const inText = totalSpans(done, bare.length).map(([start, end, rep]): Span => {
    const stop = end === 0 ? 0 : (pos[end - 1] ?? 0) + 1;
    return [start === end ? stop : (pos[start] ?? 0), stop, rep]; // chỗ chỉ viết thêm chữ thì không lấy đi gì
  });
  return applySpans(text, inText);
}
