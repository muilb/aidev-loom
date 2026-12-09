// Chuyển contract 02 §5b ↔ wire của Jev (đã xác nhận bằng fixture thật ở S10, profile typesafe).
// Wire: request {model, state, questions} giống contract; response:
//   noul   → {type, noul}                       (contract: p)
//   choice → {type, choice, confidence, probabilities}
//   score  → {type, score, confidence, legend, probabilities["0".."n"]}  (legend bỏ)
//   usage  → {input_tokens, output_tokens}
// Kiểm INV-15: mỗi câu hỏi có đúng một answer cùng loại, nhãn thuộc tập đã khai báo — sai → `internal`.
import { DecisionError } from '@aidev/contracts';
import type { Answer, DecisionRequest, DecisionResponse, Question } from '@aidev/contracts';

export function buildBody(req: DecisionRequest): string {
  return JSON.stringify({ model: req.model, state: req.state, questions: req.questions });
}

type Obj = Record<string, unknown>;

function isObj(x: unknown): x is Obj {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}
function isProb(x: unknown): x is number {
  return typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 1;
}
function bad(msg: string): DecisionError {
  return new DecisionError('internal', `Jev trả sai định dạng: ${msg}`);
}

function probabilities(raw: unknown, allowed: readonly string[], key: string): Record<string, number> {
  if (!isObj(raw)) throw bad(`${key}.probabilities`);
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!allowed.includes(k)) throw bad(`${key}: nhãn ngoài tập khai báo`);
    if (!isProb(v)) throw bad(`${key}.probabilities.${k}`);
    out[k] = v;
  }
  return out;
}

function parseAnswer(key: string, q: Question, raw: unknown): Answer {
  if (!isObj(raw) || raw['type'] !== q.type) throw bad(`${key}: thiếu hoặc sai loại`);
  if (q.type === 'noul') {
    if (!isProb(raw['noul'])) throw bad(`${key}.noul`);
    return { type: 'noul', p: raw['noul'] };
  }
  if (!isProb(raw['confidence'])) throw bad(`${key}.confidence`);
  if (q.type === 'choice') {
    const labels = Object.keys(q.criteria);
    const choice = raw['choice'];
    if (typeof choice !== 'string' || !labels.includes(choice)) throw bad(`${key}: nhãn ngoài tập khai báo`);
    return { type: 'choice', choice, confidence: raw['confidence'], probabilities: probabilities(raw['probabilities'], labels, key) };
  }
  const levels = q.criteria.map((_, i) => String(i));
  const score = raw['score'];
  if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > q.criteria.length - 1) throw bad(`${key}.score`);
  return { type: 'score', score, confidence: raw['confidence'], probabilities: probabilities(raw['probabilities'], levels, key) };
}

function tokens(x: unknown): number {
  return typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : 0;
}

export function parseResponse(req: DecisionRequest, body: unknown, latencyMs: number): DecisionResponse {
  if (!isObj(body) || !isObj(body['answers'])) throw bad('thiếu answers');
  const rawAnswers = body['answers'];
  const answers: Record<string, Answer> = {};
  for (const [key, q] of Object.entries(req.questions)) answers[key] = parseAnswer(key, q, rawAnswers[key]);
  const usage = isObj(body['usage']) ? body['usage'] : {};
  return {
    model: typeof body['model'] === 'string' ? body['model'] : req.model,
    answers,
    usage: { inputTokens: tokens(usage['input_tokens']), outputTokens: tokens(usage['output_tokens']) },
    latencyMs,
  };
}

/** Độ dài state tính theo ký tự (giới hạn F14 R10). */
export function stateChars(state: string | object): number {
  return typeof state === 'string' ? state.length : JSON.stringify(state).length;
}
