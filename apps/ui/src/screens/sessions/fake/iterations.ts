// Dữ liệu giả của từng vòng (F03 R12) cho test / dev trên engine giả; engine thật: `service-session-views` (T-03-41).
import type { ApiOutput, ApiParsedInput, Id, IterationFeedback, SessionIteration } from '@aidev/contracts';
import { fakeId } from './transcript.ts';

export interface IterationsHandlerHost {
  handle(name: 'session.iterations', fn: (input: ApiParsedInput<'session.iterations'>) => ApiOutput<'session.iterations'>): void;
}

export const fakeFeedback = (n: number, message: string, patch: Partial<IterationFeedback> = {}): IterationFeedback =>
  ({ id: fakeId(n, '01F'), severity: 'major', file: 'src/validate/email.ts', line: n, message, state: 'resolved', ...patch });

const sha = (n: number) => (n % 16).toString(16).repeat(40);

/** `steps` viết gọn `code:passed`. Commit mặc định: vòng n đi từ commit n tới n + 1. */
export function fakeIteration(n: number, steps: readonly `${string}:${SessionIteration['steps'][number]['state']}`[], patch: Partial<SessionIteration> = {}): SessionIteration {
  return {
    iteration: n, opened: null, feedback: [], commits: { from: sha(n), to: sha(n + 1) }, checked: true, findings: { found: 0, resolved: 0, reopened: 0, open: 0, dismissed: 0 },
    steps: steps.map((s, i) => { const [stepId = '', state = 'passed'] = s.split(':'); return { stepId, stepRunId: fakeId(n * 100 + i, '01R'), state: state as 'passed' }; }), ...patch,
  };
}

/** Ba vòng của workflow `implement` giả: review trượt, rồi người yêu cầu sửa và agent đang chạy lại. */
export function fakeThreeIterations(text = { first: 'Email thiếu tên miền cấp cao vẫn được nhận.', second: 'Chưa có test cho email có dấu cách ở cuối.', comment: 'đổi câu báo lỗi cho dễ hiểu hơn.' }): SessionIteration[] {
  return [
    fakeIteration(3, ['code:running'], { opened: { by: 'request_changes', stepId: 'approve', comment: text.comment }, commits: null, checked: false, findings: { found: 0, resolved: 0, reopened: 0, open: 1, dismissed: 0 } }),
    fakeIteration(2, ['code:passed', 'test:passed', 'review:passed', 'approve:failed'], {
      opened: { by: 'goto', stepId: 'review', comment: null }, findings: { found: 1, resolved: 2, reopened: 0, open: 1, dismissed: 0 },
      feedback: [fakeFeedback(12, text.first), fakeFeedback(4, text.second, { severity: 'minor', file: 'test/email.test.ts', line: null })],
    }),
    fakeIteration(1, ['plan:passed', 'code:passed', 'test:passed', 'review:failed'], { findings: { found: 2, resolved: 0, reopened: 0, open: 2, dismissed: 0 } }),
  ];
}

/** Trang theo `limit`, con trỏ là số vòng như engine thật. */
export function registerFakeIterations(engine: IterationsHandlerHost, store: Map<Id, SessionIteration[]>): void {
  engine.handle('session.iterations', ({ sessionId, cursor, limit }) => {
    const all = (store.get(sessionId) ?? []).filter((r) => cursor === undefined || r.iteration < Number(cursor));
    const last = all[limit - 1];
    return { items: all.slice(0, limit), nextCursor: last && all.length > limit ? String(last.iteration) : null };
  });
}
