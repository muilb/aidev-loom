// T-09-14: hợp đồng trả lời thẻ `decision` (R11, `DECISION_INPUT_FIELD`) và query `session.findings` (02 §11, F09 R12).
import { describe, expect, it } from 'vitest';
import {
  DECISION_INPUT_FIELD,
  ENGINE_QUERIES,
  FindingViewSchema,
  InputSubmitSchema,
  MAX_PAGE_LIMIT,
  SESSION_FINDINGS_PAGE_MAX,
  SessionFindingsInputSchema,
  apiKind,
  decisionInputSpec,
  validateInputValues,
  type FindingView,
} from '../src/index.ts';

const ID = '01J0000000000000000000000A';
const SID = '01J0000000000000000000000B';

describe('thẻ decision: trả lời bằng input.submit { choice } (R11)', () => {
  const payload = { options: [{ label: 'feature' }, { label: 'bugfix' }, { label: 'other' }] };

  it('trường cố định "choice", enum đúng các nhãn theo thứ tự', () => {
    expect(DECISION_INPUT_FIELD).toBe('choice');
    expect(decisionInputSpec(payload)).toEqual({ choice: { type: 'enum', values: ['feature', 'bugfix', 'other'] } });
  });

  it('nhãn trong options → ok; nhãn lạ / thiếu / thêm trường → lỗi', () => {
    const spec = decisionInputSpec(payload);
    expect(validateInputValues(spec, { choice: 'other' })).toEqual({ ok: true, values: { choice: 'other' } });
    expect(validateInputValues(spec, { choice: 'refactor' })).toEqual({ ok: false, errors: [{ field: 'choice', code: 'not_in_enum' }] });
    expect(validateInputValues(spec, {})).toEqual({ ok: false, errors: [{ field: 'choice', code: 'missing' }] });
    expect(validateInputValues(spec, { choice: 'feature', note: 'x' })).toEqual({ ok: false, errors: [{ field: 'note', code: 'unknown' }] });
  });

  it('51 nhãn (50 phương án + other) vẫn dựng được form và kiểm được', () => {
    const many = { options: Array.from({ length: 51 }, (_, i) => ({ label: `o${i}` })) };
    expect(validateInputValues(decisionInputSpec(many), { choice: 'o50' }).ok).toBe(true);
  });

  it('gửi qua input.submit dạng approval', () => {
    expect(InputSubmitSchema.parse({ approvalId: ID, values: { choice: 'bugfix' } })).toEqual({ approvalId: ID, values: { choice: 'bugfix' } });
  });
});

describe('session.findings (02 §11)', () => {
  const view = (over: Partial<FindingView> = {}): FindingView => ({
    id: ID,
    severity: 'major',
    file: 'src/a.ts',
    line: 12,
    message: 'Thiếu kiểm null',
    source: 'review',
    state: 'open',
    firstSeenIteration: 1,
    lastSeenIteration: 2,
    markedProbability: null,
    note: null,
    mergedInto: null,
    updatedAt: 1_765_000_000_000,
    ...over,
  });

  it('là query; mặc định 100, trần 500 (INV-11)', () => {
    expect(apiKind('session.findings')).toBe('query');
    expect(SESSION_FINDINGS_PAGE_MAX).toBeLessThanOrEqual(MAX_PAGE_LIMIT);
    expect(ENGINE_QUERIES['session.findings'].input.parse({ sessionId: SID })).toEqual({ sessionId: SID, limit: 100 });
    expect(SessionFindingsInputSchema.safeParse({ sessionId: SID, limit: 501 }).success).toBe(false);
  });

  it('lọc theo trạng thái: tập con không trùng, không rỗng, trạng thái lạ bị từ chối', () => {
    expect(SessionFindingsInputSchema.parse({ sessionId: SID, states: ['open', 'reopened'] }).states).toEqual(['open', 'reopened']);
    for (const states of [[], ['open', 'open'], ['closed']]) expect(SessionFindingsInputSchema.safeParse({ sessionId: SID, states }).success).toBe(false);
  });

  it('finding đã lưu: id bắt buộc, mọi trạng thái vòng đời, nguồn check:<tên>', () => {
    expect(FindingViewSchema.parse(view())).toEqual(view());
    expect(FindingViewSchema.parse(view({ state: 'dismissed', note: 'false positive: đã kiểm ở middleware' })).note).toContain('middleware');
    expect(FindingViewSchema.parse(view({ state: 'marked_resolved', markedProbability: 0.91, source: 'check:unit' })).markedProbability).toBe(0.91);
    expect(FindingViewSchema.parse(view({ state: 'merged_into', mergedInto: SID })).mergedInto).toBe(SID);
    const { id: _id, ...noId } = view();
    expect(FindingViewSchema.safeParse(noId).success).toBe(false);
    expect(FindingViewSchema.safeParse(view({ lastSeenIteration: 0 })).success).toBe(false);
    expect(FindingViewSchema.safeParse(view({ state: 'marked_resolved', markedProbability: 1.2 })).success).toBe(false);
  });

  it('trường phụ chỉ có ở đúng trạng thái; mergedInto bắt buộc khi merged_into; vòng thấy đầu không sau vòng thấy cuối', () => {
    const bad: Partial<FindingView>[] = [
      { markedProbability: 0.5 },
      { state: 'dismissed', markedProbability: 0.5 },
      { note: 'lý do không thuộc trạng thái này' },
      { state: 'marked_resolved', note: 'x' },
      { mergedInto: SID },
      { state: 'merged_into' },
      { firstSeenIteration: 3, lastSeenIteration: 2 },
    ];
    for (const over of bad) expect(FindingViewSchema.safeParse(view(over)).success, JSON.stringify(over)).toBe(false);
    expect(FindingViewSchema.safeParse(view({ firstSeenIteration: 2, lastSeenIteration: 2 })).success).toBe(true);
    // Dòng thiếu dữ liệu phụ (không có bản ghi decisions, dòng cũ thiếu resolution_note) vẫn qua schema.
    expect(FindingViewSchema.safeParse(view({ state: 'marked_resolved' })).success).toBe(true);
    expect(FindingViewSchema.safeParse(view({ state: 'dismissed' })).success).toBe(true);
  });

  it('trang trả về: items ≤ 500, nextCursor null khi hết', () => {
    const out = ENGINE_QUERIES['session.findings'].output;
    expect(out.parse({ items: [view()], nextCursor: null }).items).toHaveLength(1);
    expect(out.safeParse({ items: Array.from({ length: 501 }, () => view()), nextCursor: null }).success).toBe(false);
  });
});
