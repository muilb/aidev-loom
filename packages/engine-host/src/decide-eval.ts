// Eval quyết định cho `aidev-cli decide eval` (F14 R20, T-14-12): nối lõi eval của `service-decisions` với provider theo cài đặt trong
// `AIDEV_HOME` của CLI. Không qua `ctx.decide`: không session, không ghi DB, không trừ ngân sách. Không phải Engine API nên UI
// không gọi được.
import type { DecisionProvider } from '@aidev/contracts';
import { createJevProvider, MAX_RETRIES } from '@aidev/decision-jev';
import type { KernelServices } from '@aidev/kernel';
import { EVAL_POINTS, type EvalExample, type EvalPointSpec, type EvalReport, labelsOf, runDecisionEval } from '@aidev/service-decisions';
import { decisionsSettingsReader, jevKeyEnv } from './decisions-settings.ts';

export type { EvalReport } from '@aidev/service-decisions';

/** Dataset hoặc điểm không dùng được. Message không chứa nội dung dataset. */
export class EvalInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EvalInputError';
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function specOf(point: string): EvalPointSpec {
  const spec = Object.entries(EVAL_POINTS).find(([p]) => p === point)?.[1];
  if (!spec) throw new EvalInputError(`điểm không chạy eval được; dùng: ${Object.keys(EVAL_POINTS).join(', ')}`);
  return spec;
}

/** Mỗi dòng `{expected, state: {…}}` (`id`, `lang`, `note` không dùng). Sai bất kỳ dòng nào → ném trước khi gửi request nào. */
export function parseEvalDataset(point: string, text: string): EvalExample[] {
  const { question, parts } = specOf(point);
  const labels = labelsOf(question);
  const out: EvalExample[] = [];
  text.replace(/^\uFEFF/, '').split('\n').forEach((raw, i) => {
    if (raw.trim() === '') return;
    const line = i + 1;
    const bad = (why: string) => new EvalInputError(`dòng ${line}: ${why}`);
    let v: unknown;
    try {
      v = JSON.parse(raw);
    } catch {
      throw bad('không phải JSON'); // message gốc của JSON.parse chép lại nội dung dòng
    }
    if (!isObj(v) || !isObj(v['state'])) throw bad('cần object có `expected` và `state`');
    const { expected: e, state } = v;
    const expected = question.type === 'noul' && typeof e === 'boolean' ? (e ? 'yes' : 'no') : question.type === 'choice' && typeof e === 'string' ? e : null;
    if (expected === null || !labels.includes(expected)) throw bad(`\`expected\` phải là ${question.type === 'noul' ? 'true / false' : labels.join(' / ')}`);
    if (Object.keys(state).some((k) => !parts.some((p) => p.key === k))) throw bad(`\`state\` chỉ gồm ${parts.map((p) => p.key).join(', ')}`);
    out.push({
      line, expected,
      state: parts.map(({ key, title, trusted }) => {
        const part = state[key];
        if (part === undefined || part === null || part === '') throw bad(`thiếu \`state.${key}\``);
        return { title, text: typeof part === 'string' ? part : JSON.stringify(part, null, 2), ...(trusted ? {} : { untrusted: true }) };
      }),
    });
  });
  if (out.length === 0) throw new EvalInputError('dataset không có ví dụ nào');
  return out;
}

/** Một lần chạy đã đọc xong dataset, chưa gửi gì. */
export interface PreparedEval {
  /** Số câu hỏi = số request khi không phải thử lại. */
  questions: number;
  /** Trần số request, gồm thử lại của provider (R8). */
  maxRequests: number;
  provider: string;
  model: string;
  /** Host sẽ nhận dữ liệu; rỗng = không ra mạng (provider giả). */
  hosts: string[];
  run(signal: AbortSignal): Promise<EvalReport>;
}

export interface DecisionEval {
  /** Dataset sai → `EvalInputError`. */
  prepare(point: string, dataset: string): PreparedEval;
}

export function createDecisionEval(services: Pick<KernelServices, 'db' | 'events'>, given?: DecisionProvider): DecisionEval {
  const settings = decisionsSettingsReader(services);
  return {
    prepare(point, dataset) {
      const { question } = specOf(point);
      const examples = parseEvalDataset(point, dataset);
      const s = settings();
      const provider = given ?? createJevProvider({ profile: s.profile, envKey: jevKeyEnv(s), timeoutMs: s.timeoutMs });
      const { id, endpoints } = provider.manifest;
      return {
        questions: examples.length, maxRequests: examples.length * (1 + MAX_RETRIES), provider: id, model: s.model,
        hosts: [...new Set(endpoints.map((e) => URL.parse(e)?.host ?? e))],
        run: (signal) => runDecisionEval({ point, question, examples, provider, model: s.model, maxStateChars: s.maxStateChars, now: () => performance.now(), signal }),
      };
    },
  };
}
