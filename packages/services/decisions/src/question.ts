// Chuẩn bị câu hỏi gửi provider (F14 R6, E7, 02 §5b bước 3–4): thêm `other`, xáo phương án có seed, thứ tự chuẩn cho
// câu hỏi cặp; hash câu hỏi không phụ thuộc thứ tự xáo để memo (R18) ổn định.
import { randomInt } from 'node:crypto';
import { type DecideQuestion, OTHER_LABEL, redactSecrets, type DecisionStatePart, type Question } from '@aidev/contracts';
import { sha256Hex } from './state.ts';

/** PRNG mulberry32: cùng seed → cùng dãy (seed ghi vào bản ghi quyết định, AC-14-14). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher–Yates theo seed; không đổi mảng gốc. */
export function seededShuffle<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  const rnd = mulberry32(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

/** JSON ổn định: khoá object sắp xếp đệ quy (mảng giữ thứ tự: mức `score` có nghĩa theo vị trí). */
export function canonicalJson(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x,
  );
}

/** Nhãn trả lời hợp lệ của câu hỏi (INV-15). */
export const labelsOf = (q: Question): string[] =>
  q.type === 'choice' ? Object.keys(q.criteria) : q.type === 'noul' ? ['yes', 'no'] : q.criteria.map((_, i) => String(i));

/** Câu hỏi dạng tác giả viết (`with.question`, `decision.test`) → dạng gửi provider (02 §5b). */
export function providerQuestion(q: DecideQuestion): Question {
  const { type, instructions } = q;
  if (type === 'choice') return { type, instructions, criteria: q.options };
  if (type === 'score') return { type, instructions, criteria: q.levels };
  return { type, instructions, ...(q.criteria ? { criteria: q.criteria } : {}) };
}

/** Che secret trong phần chữ của câu hỏi (INV-12): câu hỏi cũng được gửi đi và lưu ở `question_json`. Nhãn giữ nguyên. */
export function redactQuestion(q: Question): Question {
  const clean = (v: unknown): unknown =>
    typeof v === 'string' ? redactSecrets(v) : Array.isArray(v) ? v.map(clean)
      : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x)])) : v;
  return clean(q) as Question;
}

export interface PrepareOptions {
  /** Thêm phương án `other` cho `choice` (R6); mặc định có. */
  other?: boolean;
  /** Seed xáo; mặc định ngẫu nhiên. Bị bỏ qua khi `pair` (câu hỏi cặp không xáo, E7). */
  seed?: number;
  /** Câu hỏi so hai đối tượng cùng vai trò. */
  pair?: boolean;
}

export interface PreparedQuestion {
  /** Câu hỏi đúng thứ tự gửi đi. */
  question: Question;
  /** sha256 của câu hỏi ở dạng chuẩn (không phụ thuộc thứ tự xáo). */
  questionHash: string;
  /** null khi không xáo (`noul`, `score`, câu hỏi cặp). */
  seed: number | null;
}

export function prepareQuestion(q: Question, opts: PrepareOptions = {}): PreparedQuestion {
  if (q.type !== 'choice') return { question: q, questionHash: sha256Hex(canonicalJson(q)), seed: null };
  const criteria: Record<string, string | null> = { ...q.criteria };
  if (opts.other !== false && !Object.hasOwn(criteria, OTHER_LABEL)) criteria[OTHER_LABEL] = 'None of the other options fits';
  const canonicalQ: Question = { ...q, criteria };
  const questionHash = sha256Hex(canonicalJson(canonicalQ));
  if (opts.pair) {
    const sorted = Object.fromEntries(Object.entries(criteria).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    return { question: { ...q, criteria: sorted }, questionHash, seed: null };
  }
  const seed = opts.seed ?? randomInt(0, 2 ** 31 - 1);
  return { question: { ...q, criteria: Object.fromEntries(seededShuffle(Object.entries(criteria), seed)) }, questionHash, seed };
}

/**
 * Thứ tự chuẩn cho câu hỏi cặp (E7): quy ước hai phần cuối của state là của `pair[0]`, `pair[1]`. Nếu id thứ nhất lớn hơn
 * thì đổi chỗ thân hai phần (giữ tiêu đề theo vị trí) → hỏi (A, B) hay (B, A) cho cùng một state.
 */
export function canonicalPairParts(parts: readonly DecisionStatePart[], pair: readonly [string, string]): DecisionStatePart[] {
  const out = [...parts];
  if (out.length < 2 || pair[0] <= pair[1]) return out;
  const a = out[out.length - 2] as DecisionStatePart;
  const b = out[out.length - 1] as DecisionStatePart;
  out[out.length - 2] = { ...a, text: b.text, untrusted: b.untrusted };
  out[out.length - 1] = { ...b, text: a.text, untrusted: a.untrusted };
  return out;
}
