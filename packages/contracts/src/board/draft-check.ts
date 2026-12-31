// Kiểm từng thẻ nháp trước khi tạo (F17 R42, R44–R46, AC-17-55): màn thẻ nháp và engine gọi cùng các hàm này. Dùng cho cả thẻ agent soạn và
// thẻ đổi từ file.
import { redactSecrets } from '../redact.ts';
import type { Locale } from '../settings.ts';
import { MAX_REQUEST_CHARS } from '../workflow.ts';
import { type Card, type CardDraft, CardDraftSchema } from './card.ts';
import { cardAgentRequest } from './content.ts';
import type { DraftCard, DraftSource } from './draft.ts';

/** Dòng nhắc thêm vào yêu cầu của thẻ phải làm sau thẻ khác, theo ngôn ngữ app của người tạo thẻ (R46); người dùng xoá được. */
const AFTER_LINE: Readonly<Record<Locale, (titles: readonly string[]) => string>> = {
  vi: (titles) => `Làm sau: ${titles.join('; ')}. Nếu chưa thấy phần đó trong code thì dừng và báo.`,
  ja: (titles) => `先に必要なタスク: ${titles.join('、')}。その部分がコードに見当たらない場合は、作業を止めて報告してください。`,
};

/** Đúng nội dung sẽ gửi, chuỗi giống khoá đã che (R44). Chưa có người phụ trách (R43). `all`: cả khối, để lấy tiêu đề của các thẻ phải làm trước. `locale`: ngôn ngữ app của người tạo thẻ. */
export function toCardDraft(card: DraftCard, all: readonly DraftCard[], locale: Locale): CardDraft {
  const before = card.after.flatMap((n) => all[n - 1]?.title.trim() ?? []);
  const request = before.length === 0 ? card.request : `${card.request.trimEnd()}\n\n${AFTER_LINE[locale](before)}`;
  return redactDraft({ title: card.title.trim(), request, criteria: card.criteria.map((c) => c.trim()), workflow: card.workflow, size: card.size, mode: 'agent', assigneeId: null });
}

/** Gọi lại sau mỗi lần người dùng sửa: chữ hiện ra phải đúng bản sẽ gửi. */
export const redactDraft = (d: CardDraft): CardDraft =>
  ({ ...d, title: redactSecrets(d.title), request: redactSecrets(d.request), criteria: d.criteria.map(redactSecrets) });

export type DraftField = 'title' | 'request' | 'criteria' | 'workflow';
/** `total_too_long`: yêu cầu cộng điều kiện xong vượt trần một session, đo như lúc sang "Sẵn sàng". */
export type DraftProblem = { field: DraftField; reason: 'invalid' | 'too_long' | 'total_too_long' | 'unknown_workflow' };

/** Lỗi làm nút tạo tắt khi thẻ còn được chọn (R44). Thiếu người, cỡ hay điều kiện xong không phải lỗi: Backlog cho phép. */
export function draftProblems(d: CardDraft, workflows: ReadonlySet<string>): DraftProblem[] {
  const found = (CardDraftSchema.safeParse(d).error?.issues ?? []).map(
    (i): DraftProblem => ({ field: i.path[0] as DraftField, reason: i.code === 'too_big' ? 'too_long' : 'invalid' }),
  );
  const has = (field: DraftField): boolean => found.some((p) => p.field === field);
  if (d.mode === 'agent' && !has('request') && !has('criteria') && cardAgentRequest({ ...d, rework: [] }).length > MAX_REQUEST_CHARS) {
    found.push({ field: 'request', reason: 'total_too_long' });
  }
  if (!has('workflow') && !workflows.has(d.workflow)) found.push({ field: 'workflow', reason: 'unknown_workflow' });
  return found.filter((p, i) => found.findIndex((q) => q.field === p.field && q.reason === p.reason) === i);
}

/** Ký tự không nhìn thấy hoặc đổi hướng chữ, trừ tab và xuống dòng: thẻ có ký tự này mặc định không chọn (R44, như R10b). */
const HIDDEN = /\r(?!\n)|(?![\t\n\r])[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2028\u2029]/u;
export const draftHasHidden = (d: Pick<CardDraft, 'title' | 'request' | 'criteria'>): boolean => [d.title, d.request, ...d.criteria].some((s) => HIDDEN.test(s));

const NOT_COMPARED = /[\p{P}\p{White_Space}\p{Cc}\p{Default_Ignorable_Code_Point}]/gu;
/** NFKC: chữ rộng và chữ hẹp (`ＣＳＶ` và `CSV`, `ｶﾅ` và `カナ`) là một. */
const titleKey = (title: string): string => title.normalize('NFKC').toLowerCase().replace(NOT_COMPARED, '');

/**
 * Hàm tìm thẻ cùng tiêu đề sau khi bỏ hoa thường, dấu câu, khoảng trắng và khác biệt chữ rộng, chữ hẹp (R44, R45). Tính cả thẻ đã "Xong"; thẻ đã huỷ không còn trên bảng nên
 * không tính. Tiêu đề chỉ có dấu câu thì không trùng với thẻ nào.
 */
export function sameTitleFinder<C extends Pick<Card, 'title' | 'state'>>(cards: readonly C[]): (title: string) => readonly C[] {
  const byKey = new Map<string, C[]>();
  for (const card of cards) {
    const key = titleKey(card.title);
    if (key !== '' && card.state !== 'cancelled') byKey.set(key, [...(byKey.get(key) ?? []), card]);
  }
  return (title) => byKey.get(titleKey(title)) ?? [];
}

/** Chuỗi để băm thành mã gửi của một thẻ (R45, plan §12.2): cùng nguồn, vị trí và nội dung thì cùng mã. Đổi dạng chuỗi thì tăng số ở đầu. */
export function draftCodeInput(source: DraftSource, index: number, d: CardDraft): string {
  const from = source.kind === 'chat' ? ['chat', source.sessionId, source.stepRunId, source.turn] : ['file', source.hash];
  return JSON.stringify(['aidev-draft', 1, from, index, [d.title, d.request, d.criteria, d.workflow, d.size, d.mode, d.assigneeId]]);
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** Viết 128 bit đầu của mã SHA-256 (hex) thành dạng ULID, vì trạm chỉ nhận mã lệnh dạng đó. */
export function hashAsUlid(sha256: string): string {
  let rest = BigInt(`0x${sha256.slice(0, 32)}`);
  let out = '';
  for (let i = 0; i < 26; i++) {
    out = (CROCKFORD[Number(rest & 31n)] ?? '') + out;
    rest >>= 5n;
  }
  return out;
}
