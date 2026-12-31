// Logic thuần của "Bắt đầu từ: Một PR đang mở" (F02 R7b, F10 R17–R20; T-10-59): chọn PR, chọn mục gửi đi, workflow nào dùng được.
import { PrUrlInputSchema, prSourceItemId, type PrOpenItem, type PrSource, type PrWorkflowBlock, type WorkflowSummary } from '@aidev/contracts';
import { hiddenCount } from '../../../components/hidden-chars.ts';

/** Workflow chọn sẵn ở lần đầu; các lần sau là workflow dùng gần nhất cho PR. */
export const FIRST_PR_WORKFLOW = 'review-pr';
/** Số PR ở cuối link. */
export const prNumberOf = (prUrl: string): number => Number(/(\d+)\/?$/.exec(prUrl)?.[1]);
export const PR_WORKFLOW_KEY = 'aidev.newSession.prWorkflow';

/** Tiện ích trên máy này, không phải cài đặt: mọi lỗi lưu trữ được bỏ qua. */
export function lastPrWorkflow(): string | undefined {
  try {
    return localStorage.getItem(PR_WORKFLOW_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}
export function rememberPrWorkflow(id: string): void {
  try {
    localStorage.setItem(PR_WORKFLOW_KEY, id);
  } catch {
    // Lần sau chỉ mất lựa chọn sẵn.
  }
}

/** Vì sao PR này không được chạy bước `check` (R20): từ bản fork, hoặc nhắm vào branch khác branch base của project. */
export type PrChecksLock = 'fork_checks' | 'other_base_checks';
export const checksLock = (source: Pick<PrSource, 'fork' | 'targetBranch'> | null, baseBranch: string | null): PrChecksLock | null =>
  source === null ? null : source.fork ? 'fork_checks' : source.targetBranch !== baseBranch ? 'other_base_checks' : null;

/** Lý do khoá một workflow: luật của engine, cộng {@link checksLock} của PR đang chọn. */
export type PrWorkflowLock = PrWorkflowBlock | PrChecksLock;
export function workflowLock(w: Pick<WorkflowSummary, 'fromPr'>, checks: PrChecksLock | null): PrWorkflowLock | null {
  if (w.fromPr === undefined) return null;
  return w.fromPr.block ?? (w.fromPr.checks ? checks : null);
}

/** Người dùng chọn → dùng gần nhất cho PR → `review-pr` → workflow đầu tiên dùng được. */
export function pickPrWorkflow(workflows: readonly WorkflowSummary[], wanted: readonly (string | undefined)[], checks: PrChecksLock | null): WorkflowSummary | undefined {
  const usable = workflows.filter((w) => workflowLock(w, checks) === null);
  return [...wanted, FIRST_PR_WORKFLOW].map((id) => usable.find((w) => w.id === id)).find((w) => w !== undefined) ?? usable[0];
}

export function filterPrs(items: readonly PrOpenItem[], query: string): readonly PrOpenItem[] {
  const q = query.trim().toLowerCase().replace(/^#(?=\d)/, '');
  return q === '' ? items : items.filter((p) => `${p.number} ${p.title} ${p.author}`.toLowerCase().includes(q));
}

/** Ô tìm có link, hoặc số PR (ghép với link của một PR cùng repo) → link PR; không phải thì `undefined`. */
export function prUrlOf(query: string, items: readonly PrOpenItem[]): string | undefined {
  const text = query.trim();
  if (text.startsWith('https://')) return PrUrlInputSchema.safeParse(text).data;
  const number = /^#?(\d{1,9})$/.exec(text)?.[1];
  return number === undefined ? undefined : items[0]?.prUrl.replace(/\d+$/, String(Number(number)));
}

/** Một mục bỏ chọn được. Dòng nhận diện là chữ của người ngoài: nơi hiện dùng `HiddenText`. */
export interface PrItem {
  id: string;
  who?: { author: string; bot: boolean; at: number; place?: string };
  text: string;
  /** Có ký tự không nhìn thấy: mặc định không chọn (F17 R10b). */
  hidden: boolean;
}
export const PR_GROUPS = ['card', 'cardComments', 'description', 'feedback'] as const;
export type PrGroupId = (typeof PR_GROUPS)[number];
export interface PrGroup {
  id: PrGroupId;
  items: readonly PrItem[];
}

const item = (id: string, text: string, who?: PrItem['who']): PrItem => ({ id, text, ...(who && { who }), hidden: hiddenCount(`${text}${who?.author ?? ''}${who?.place ?? ''}`) > 0 });

/** Các mục theo đúng thứ tự trong file sẽ gửi; bỏ nhóm trống. */
export function prGroups({ card, description, feedback }: PrSource): PrGroup[] {
  const cardText = card && [card.title, card.request, ...card.criteria, ...card.rework.map((r) => r.reason)].join('\n');
  const items: Record<PrGroupId, PrItem[]> = {
    card: cardText === null ? [] : [item('card', cardText)],
    cardComments: (card?.comments ?? []).map((c) => item(prSourceItemId('card', c.id), c.text, { author: c.author, bot: false, at: c.at })),
    description: description.trim() === '' ? [] : [item('description', description)],
    feedback: feedback.map((f) => item(prSourceItemId('pr', f.id), f.body, {
      author: f.author, bot: f.bot, at: f.createdAt, ...(f.at && { place: f.at.line === undefined ? f.at.path : `${f.at.path}:${f.at.line}` }),
    })),
  };
  return PR_GROUPS.map((id) => ({ id, items: items[id] })).filter((g) => g.items.length > 0);
}

/** Lựa chọn của người dùng theo mã mục; vắng = theo mặc định. */
export type PrChoices = Readonly<Record<string, boolean>>;
export const isChosen = (i: Pick<PrItem, 'id' | 'hidden'>, choices: PrChoices): boolean => choices[i.id] ?? !i.hidden;
/** Bật cả nhóm không kéo theo mục có ký tự ẩn: mục đó phải chọn riêng. */
export const chooseGroup = (g: PrGroup, on: boolean): PrChoices => Object.fromEntries(g.items.filter((i) => !on || !i.hidden).map((i) => [i.id, on]));
