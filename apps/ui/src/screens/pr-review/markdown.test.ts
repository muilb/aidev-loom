import { expect, it } from 'vitest';
import { fakeReviewer, fakeReviewFinding } from '../sessions/fake/reviews.ts';
import { copyable } from './copyable.ts';
import { reviewMarkdown } from './markdown.ts';

it('AC-10-55: đủ mức, file, dòng, chữ; `@tên` không nhắc ai; dòng sau thụt vào; ký tự ẩn hiện thành mã', () => {
  const findings = [
    fakeReviewFinding(3, 'Hỏi @an trước\n\ndòng hai\u202e', { file: 'src/a.ts', severity: 'critical' }), fakeReviewFinding(1, 'cả file', { file: 'a`b.ts', line: null, severity: 'minor' }),
    fakeReviewFinding(2, 'thiếu yêu cầu', { file: null, line: null }),
  ];
  expect(reviewMarkdown({ title: 'Tiêu đề', findings, unseen: 'Chưa xem hết' })).toBe([
    'Tiêu đề', '', 'Chưa xem hết', '', '- `src/a.ts:3` **critical**: Hỏi `@\u2060an` trước', '', '  dòng hai⟨U+202E⟩', '- `` a`b.ts `` **minor**: cả file', '- **major**: thiếu yêu cầu',
  ].join('\n'));
});

it('finding đã bỏ qua hay đã gộp không chép; hai reviewer cùng nêu thì một lần', () => {
  const f = fakeReviewFinding(1, 'a');
  const reviewers = [fakeReviewer(1, [f, fakeReviewFinding(2, 'b', { state: 'dismissed' })]), fakeReviewer(2, [f, fakeReviewFinding(3, 'c', { state: 'merged_into' }), fakeReviewFinding(4, 'd')])];
  expect(copyable(reviewers).map((x) => x.message)).toEqual(['a', 'd']);
});
