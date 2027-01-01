// Dựng đúng những chữ được gửi tới Jev khi gợi ý workflow (F02 R10d). Mọi chữ qua bộ che khoá TRƯỚC, rồi mới cắt: cắt trước thì một khoá
// bị cắt đôi không còn giống khoá nữa và lọt qua bộ che (INV-12).
import { OTHER_LABEL, redactSecrets, WORKFLOW_SUGGEST_LIMITS } from '@aidev/contracts';
import { buildState, EVAL_POINTS, prepareQuestion, type PreparedQuestion } from '@aidev/service-decisions';

const LIMITS = WORKFLOW_SUGGEST_LIMITS;

/** Workflow chạy được ở project, đã tin cậy và có nhận yêu cầu; `engine-host` lọc. */
export interface SuggestWorkflow {
  id: string;
  title: string;
  description: string | null;
}

/** Cắt theo ký tự, không để lại nửa đầu của một cặp surrogate. */
const cut = (s: string, max: number): string => (s.length <= max ? s : s.slice(0, max).replace(/[\uD800-\uDBFF]$/, ''));

/** Số ký tự không tính khoảng trắng. */
export const requestLength = (request: string): number => [...request.replace(/\s+/g, '')].length;

/** `other` là phương án dành riêng của Jev (F14 R6): workflow trùng id đó không nằm trong câu hỏi. */
export const askable = (workflows: readonly SuggestWorkflow[]): SuggestWorkflow[] => workflows.filter((w) => w.id !== OTHER_LABEL);

/** Câu hỏi là câu đã đo ở `EVAL_POINTS`, phương án là workflow của project. */
export function routeQuestion(workflows: readonly SuggestWorkflow[]): PreparedQuestion {
  const text = ({ title, description }: SuggestWorkflow): string => {
    const about = description === null ? '' : cut(redactSecrets(description).trim(), LIMITS.description);
    return about === '' ? redactSecrets(title) : `${redactSecrets(title)}: ${about}`;
  };
  const instructions = EVAL_POINTS['workflow.route']?.question.instructions ?? '';
  return prepareQuestion({ type: 'choice', instructions, criteria: Object.fromEntries(workflows.map((w) => [w.id, text(w)])) });
}

export function routeState(request: string, maxStateChars: number): { text: string; truncated: boolean } {
  const safe = redactSecrets(request).trim();
  const kept = cut(safe, LIMITS.request);
  const state = buildState([{ title: 'Request', text: kept }], maxStateChars);
  return { text: state.text, truncated: state.truncated || kept !== safe };
}
