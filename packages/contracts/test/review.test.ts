// T-07-01: khai báo bước `review` (F07 §4, §6, R1b, R2; ADR-003).
import { describe, expect, it } from 'vitest';
import {
  checkStrictJsonSchema, FindingSchema, REVIEW_LIMITS, REVIEWER_REPLY_JSON_SCHEMA, reviewerKey, ReviewerReplySchema, ReviewStepOutputSchema,
  ReviewStepWithSchema, strictJsonSchemaToZod,
} from '../src/index.ts';

const SHA = 'a'.repeat(40);
const finding = { ref: null, file: 'src/a.ts', line: 3, severity: 'major', message: 'thiếu kiểm tra null' };

describe('contracts/review — `with` của bước review (T-07-01)', () => {
  it('không khai gì → một reviewer theo vai trò gốc, khác model, chặn critical và major', () => {
    expect(ReviewStepWithSchema.parse({})).toEqual({
      reviewers: [{ role: 'reviewer' }], parallel: false, diversity: 'model', context: [], threshold: { max_critical: 0, max_major: 0 },
    });
  });

  it('ví dụ ở F07 §4 → chuỗi agent đổi sang cặp provider + model; đọc lại lần hai ra y nguyên', () => {
    const out = ReviewStepWithSchema.parse({
      reviewers: [{ agent: ['codex', 'claude/opus', 'claude/sonnet'] }, { role: 'security-reviewer' }, { agent: 'claude/opus' }],
      parallel: false,
      diversity: 'provider',
      context: [{ text: '{{steps.plan.output.finalText}}' }, { files: ['docs/specs/**/spec.md'] }],
      criteria_file: 'prompts/review-criteria.md',
      memory: { level: 'lean' },
      threshold: { max_critical: 0, max_minor: 5 },
    });
    expect(out.reviewers).toEqual([
      { role: 'reviewer', agent: [{ provider: 'codex', model: 'default' }, { provider: 'claude', model: 'opus' }, { provider: 'claude', model: 'sonnet' }] },
      { role: 'security-reviewer' },
      { role: 'reviewer', agent: [{ provider: 'claude', model: 'opus' }] },
    ]);
    expect(out.threshold).toEqual({ max_critical: 0, max_major: 0, max_minor: 5 });
    expect(ReviewStepWithSchema.parse(out)).toEqual(out);
  });

  it.each([
    ['không reviewer nào', { reviewers: [] }],
    ['bốn reviewer (Q-F07-5)', { reviewers: [{}, {}, {}, {}] }],
    ['trường lạ của reviewer', { reviewers: [{ model: 'opus' }] }],
    ['trường lạ của bước', { prompt: 'x' }],
    ['chuỗi agent rỗng', { reviewers: [{ agent: [] }] }],
    ['context vừa text vừa files', { context: [{ text: 'x', files: ['a.md'] }] }],
    ['ngưỡng âm', { threshold: { max_major: -1 } }],
    ['diversity lạ', { diversity: 'vendor' }],
  ])('%s → lỗi', (_name, w) => {
    expect(ReviewStepWithSchema.safeParse(w).success).toBe(false);
  });

  it('R1d: project_instructions là true hoặc false, vắng = không kèm quy tắc của nhóm', () => {
    expect(ReviewStepWithSchema.parse({ project_instructions: true })).toMatchObject({ project_instructions: true });
    expect(ReviewStepWithSchema.parse({})).not.toHaveProperty('project_instructions');
    expect(ReviewStepWithSchema.safeParse({ project_instructions: 'CLAUDE.md' }).success).toBe(false);
  });

  it('R5: parallel là true hoặc false, vắng = chạy lần lượt', () => {
    expect([{}, { parallel: false }, { parallel: true }].map((w) => ReviewStepWithSchema.parse(w).parallel)).toEqual([false, false, true]);
    expect(ReviewStepWithSchema.safeParse({ parallel: 'true' }).success).toBe(false);
  });

  it.each(['../secret.md', 'docs/../../x', 'docs\\..\\..\\x', '/etc/hosts', '\\\\may\\chung', 'C:\\x.md', 'c:x.md'])('R1b: context.files, criteria_file %s ngoài repo → lỗi', (p) => {
    expect(ReviewStepWithSchema.safeParse({ context: [{ files: [p] }] }).success).toBe(false);
    expect(ReviewStepWithSchema.safeParse({ criteria_file: p }).success).toBe(false);
  });

  it('R1b: tên file có hai dấu chấm vẫn dùng được', () => {
    expect(ReviewStepWithSchema.safeParse({ context: [{ files: ['docs/a..b.md', '.aidev/x.md'] }], criteria_file: 'prompts/tieu..chi.md' }).success).toBe(true);
  });
});

describe('contracts/review — reviewer trả về (F07 R2, ADR-003)', () => {
  const fromJson = strictJsonSchemaToZod(REVIEWER_REPLY_JSON_SCHEMA);

  it('schema gửi provider thuộc tập con strict', () => {
    expect(checkStrictJsonSchema(REVIEWER_REPLY_JSON_SCHEMA)).toEqual([]);
  });

  const { ref: _ref, ...noRef } = finding;
  it.each([
    ['đạt, không finding', { verdict: 'pass', findings: [] }, true],
    ['có finding', { verdict: 'fail', findings: [finding] }, true],
    ['thiếu yêu cầu, không gắn file', { verdict: 'fail', findings: [{ ...finding, file: null, line: null }] }, true],
    ['ref lạ vẫn nhận, bước gộp sẽ bỏ', { verdict: 'fail', findings: [{ ...finding, ref: 'không-có' }] }, true],
    ['đủ trần finding', { verdict: 'fail', findings: Array.from({ length: REVIEW_LIMITS.findings }, () => finding) }, true],
    ['quá trần finding', { verdict: 'fail', findings: Array.from({ length: REVIEW_LIMITS.findings + 1 }, () => finding) }, false],
    ['vắng khoá ref', { verdict: 'fail', findings: [noRef] }, false],
    ['khoá lạ', { verdict: 'pass', findings: [], note: 'x' }, false],
    ['verdict lạ', { verdict: 'ok', findings: [] }, false],
    ['mức lạ', { verdict: 'fail', findings: [{ ...finding, severity: 'blocker' }] }, false],
    ['dòng 0', { verdict: 'fail', findings: [{ ...finding, line: 0 }] }, false],
    ['file rỗng', { verdict: 'fail', findings: [{ ...finding, file: '' }] }, false],
    ['câu quá dài', { verdict: 'fail', findings: [{ ...finding, message: 'x'.repeat(4001) }] }, false],
  ])('%s → hai schema cho cùng kết quả', (_name, reply, ok) => {
    expect([ReviewerReplySchema.safeParse(reply).success, fromJson.safeParse(reply).success]).toEqual([ok, ok]);
  });
});

describe('contracts/review — finding và output của bước (F07 R5, §6)', () => {
  it('khoá reviewer dùng được cho finding và output', () => {
    const reporter = reviewerKey('review', 1);
    expect(reporter).toBe('review#2');
    const base = { file: null, line: null, severity: 'major', message: 'x', source: 'review' };
    expect(FindingSchema.safeParse({ ...base, reporter }).success).toBe(true);
    expect(FindingSchema.safeParse(base).success).toBe(true);
    expect(FindingSchema.safeParse({ ...base, reporter: 'review' }).success).toBe(false);
    // T-07-18: khoá của finding được giữ là id đã lưu hoặc fingerprint, không rỗng, không dài hơn.
    expect(['01J0000000000000000000000Z', 'f'.repeat(64), '', 'f'.repeat(65)].map((sameAs) => FindingSchema.safeParse({ ...base, sameAs }).success)).toEqual([true, true, false, false]);
    const out = {
      checkedSha: SHA, verdict: 'fail', reviews: [{ reporter, provider: 'codex', model: 'default', verdict: 'fail' }],
      context: [{ kind: 'text', chars: 12, inlined: true }, { kind: 'file', path: 'docs/a.md', chars: 90_000, inlined: false }],
    };
    expect(ReviewStepOutputSchema.parse(out)).toEqual(out);
    expect(ReviewStepOutputSchema.safeParse({ ...out, checkedSha: 'HEAD' }).success).toBe(false);
    // F10 R20: thay đổi không vừa prompt.
    const unseen = { count: 2, total: 5, files: ['a.ts', 'b.ts'] };
    expect(ReviewStepOutputSchema.parse({ ...out, unseen })).toEqual({ ...out, unseen });
    for (const bad of [{ ...unseen, count: 0 }, { ...unseen, count: 1 }, { ...unseen, total: 1 }, { ...unseen, count: 200, total: 200, files: Array(101).fill('a') }]) {
      expect(ReviewStepOutputSchema.safeParse({ ...out, unseen: bad }).success).toBe(false);
    }
  });
});
