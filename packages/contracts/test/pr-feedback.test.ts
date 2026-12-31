// Khai báo góp ý trên PR (F10 R8b, R11–R14, 02 §11; T-10-34).
import { describe, expect, it } from 'vitest';
import {
  apiKind, domainEventPayloadSchema, GitPrBlockedOutputSchema, GitPrOutputSchema, isNewFeedback, PrFeedbackItemSchema, PrFeedbackStartInputSchema, prFeedbackHashInput,
  PrPushBlockedSchema, PrReadingSchema, SessionResumeInputSchema,
  TopicSchema, topicEventSchema, WorkspacePinSchema, type PrFeedbackItem,
} from '../src/index.ts';

const sha = 'a'.repeat(40);
const hash = 'b'.repeat(64);
const id = '01JF0000000000000000000000';
const prUrl = 'https://github.com/acme/app/pull/12';
const item = (extra: Partial<PrFeedbackItem> = {}): PrFeedbackItem => ({
  id: 'IC_1', contentHash: hash, kind: 'comment', author: 'binh', bot: false, prAuthor: false, body: 'Đổi tên hàm này.', createdAt: 1, url: `${prUrl}#issuecomment-1`, resolved: false, ...extra,
});
const at = { path: 'src/a.ts', line: 3, diffHunk: '@@', outdated: false, threadId: 'T_1' };

describe('một góp ý', () => {
  it('vị trí chỉ đi với góp ý theo dòng, trạng thái chỉ đi với review', () => {
    const ok = (extra: Partial<PrFeedbackItem>) => PrFeedbackItemSchema.safeParse(item(extra)).success;
    expect([ok({}), ok({ kind: 'line', at }), ok({ kind: 'review', reviewState: 'approved' })]).toEqual([true, true, true]);
    expect([ok({ at }), ok({ kind: 'line' }), ok({ kind: 'review' }), ok({ reviewState: 'approved' }), ok({ body: '' }), ok({ url: 'http://github.com/a' })]).toEqual(Array(6).fill(false));
  });

  it('AC-10-40: băm theo chữ và file; đoạn code cũ đi hay được đánh dấu xong thì không đổi', () => {
    const base = prFeedbackHashInput(item({ kind: 'line', at }));
    expect(prFeedbackHashInput(item({ kind: 'line', at: { ...at, outdated: true, line: 9 }, resolved: true }))).toBe(base);
    expect(prFeedbackHashInput(item({ kind: 'line', at, body: 'Khác' }))).not.toBe(base);
  });

  it('AC-10-33: góp ý mới = của người, chưa giao hoặc bị sửa sau khi giao, chưa xong, chưa rút', () => {
    const isNew = (extra: Partial<PrFeedbackItem>, given: { sessionId: string; changed: boolean } | null = null) => isNewFeedback({ item: item(extra), given });
    expect([isNew({}), isNew({ prAuthor: true }), isNew({}, { sessionId: id, changed: true })]).toEqual([true, true, true]);
    expect([isNew({ bot: true }), isNew({ resolved: true }), isNew({ kind: 'review', reviewState: 'dismissed' }), isNew({}, { sessionId: id, changed: false }), isNew({ resolved: true }, { sessionId: id, changed: true })]).toEqual(Array(5).fill(false));
  });
});

describe('bản đọc PR', () => {
  it('R11: số góp ý bị bỏ qua là số đếm; bản đọc cũ chưa có trường này vẫn đọc được', () => {
    const ok = (extra: object) =>
      PrReadingSchema.safeParse({ state: 'open', branch: 'aidev/an/7-sua', headSha: sha, fork: false, changedAt: 1, approved: 0, changesRequested: 0, items: [], hasOlder: false, ...extra }).success;
    expect([ok({}), ok({ skipped: 0 }), ok({ skipped: 3 }), ok({ skipped: -1 })]).toEqual([true, true, true, false]);
  });
});

describe('pr.feedback.start', () => {
  const ok = (extra: object) => PrFeedbackStartInputSchema.safeParse({ sessionId: id, headSha: sha, items: [], frameId: '0123456789abcdef', ...extra }).success;
  const one = { id: 'IC_1', contentHash: hash };
  it('phải có góp ý hoặc ý ghi thêm, không chọn trùng; ghi thêm tối đa 4 000 ký tự', () => {
    expect([ok({ items: [one] }), ok({ note: 'sửa nhé' }), ok({ note: 'x'.repeat(4000) })]).toEqual([true, true, true]);
    expect([ok({}), ok({ note: ' \n' }), ok({ items: [one, one] }), ok({ note: 'x'.repeat(4001) })]).toEqual([false, false, false, false]);
  });

  it('R14: bắt buộc có mã khung đúng 16 chữ số hex', () => {
    expect(['', '0123456789ABCDEF', '0123456789abcde', 'x"> 456789abcdef', undefined].map((frameId) => ok({ items: [one], frameId }))).toEqual([false, false, false, false, false]);
  });

  it('R15: chưa đọc được PR → chỉ giao ý ghi thêm và phải chọn mở PR mới', () => {
    expect(ok({ headSha: null, note: 'dán tay', newPr: true })).toBe(true);
    expect([ok({ headSha: null, note: 'dán tay' }), ok({ headSha: null, items: [one], newPr: true })]).toEqual([false, false]);
  });
});

describe('phần thêm vào khai báo cũ', () => {
  it('lệnh, query, topic pr', () => {
    expect(['pr.feedback.refresh', 'pr.feedback.start', 'pr.feedback', 'pr.feedbackSummary', 'pr.fixSummary', 'pr.pushBlocked'].map(apiKind)).toEqual(['command', 'command', 'query', 'query', 'query', 'query']);
    expect(TopicSchema.safeParse('pr').success).toBe(true);
    const event = { type: 'pr_feedback', prUrl, projectId: id, sessionId: id };
    expect([topicEventSchema('pr').safeParse(event).success, topicEventSchema('pr').safeParse({ ...event, body: 'x' }).success]).toEqual([true, false]);
  });

  it('AC-10-29 (hình dạng): output git.pr khi đẩy tiếp; dữ liệu cũ vẫn đọc được', () => {
    const ok = (o: object) => GitPrOutputSchema.safeParse({ pushedSha: sha, ...o }).success;
    expect([ok({ kind: 'pr', url: prUrl }), ok({ kind: 'pr', url: prUrl, via: 'gh', bodyBlockHash: hash })]).toEqual([true, true]);
    expect(ok({ kind: 'pr', url: prUrl, continued: true, bodyUpdated: false, bodyBlockHash: hash })).toBe(true);
    expect([ok({ kind: 'compare', url: prUrl, continued: true }), ok({ kind: 'pr', url: prUrl, continued: true, via: 'gh' }), ok({ kind: 'pr', url: prUrl, bodyUpdated: true })]).toEqual([false, false, false]);
  });

  it('AC-10-30 (hình dạng): lý do không đẩy tiếp được chỉ gồm ba mã, không kèm chữ; không lẫn với output khi đẩy được', () => {
    const ok = (o: object) => GitPrBlockedOutputSchema.safeParse(o).success;
    expect(['pr_not_open', 'pr_head_moved', 'pr_branch_mismatch', 'pr_unreadable', 'lock_busy'].map((pushBlocked) => ok({ pushBlocked }))).toEqual([true, true, true, false, false]);
    expect([ok({ pushBlocked: 'pr_not_open', message: 'x' }), GitPrOutputSchema.safeParse({ pushBlocked: 'pr_not_open' }).success, ok({ kind: 'pr', url: prUrl, pushedSha: sha })]).toEqual([false, false, false]);
    expect([PrPushBlockedSchema.safeParse({ prUrl, reason: 'pr_head_moved' }).success, PrPushBlockedSchema.safeParse({ prUrl, reason: 'pr_unreadable' }).success]).toEqual([true, false]);
  });

  it('pin.continues, session.resume.newPr', () => {
    const pin = { user: 'an', baseSha: sha, baseBranch: 'main', baseRef: 'origin/main', lfs: false, submodules: false, projectBase: true };
    const cont = { prUrl, branch: 'aidev/an/7-sua', sha };
    const ok = (extra: object) => WorkspacePinSchema.safeParse({ ...pin, ...extra }).success;
    expect([ok({}), ok({ continues: cont }), ok({ continues: { ...cont, branch: 'main' } })]).toEqual([true, true, false]);
    expect([true, false].map((newPr) => SessionResumeInputSchema.safeParse({ sessionId: id, newPr }).success)).toEqual([true, false]);
  });

  it('hai event không nhận chữ của góp ý', () => {
    const ok = (type: 'pr_updated' | 'pr_feedback_given', payload: object) => domainEventPayloadSchema(type)?.safeParse(payload).success;
    const updated = { url: prUrl, branch: 'aidev/an/7-sua', sha, bodyUpdated: true };
    const given = { prUrl, sessionId: id, count: 2, newPr: false };
    expect([ok('pr_updated', updated), ok('pr_feedback_given', given)]).toEqual([true, true]);
    expect([ok('pr_updated', { ...updated, title: 'x' }), ok('pr_feedback_given', { ...given, authors: ['binh'] })]).toEqual([false, false]);
  });
});
