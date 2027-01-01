// T-06-16: type gateway của StepContext + Finding ở contracts/step.ts (02 §4, Q2-F06-2).
import { describe, expect, it } from 'vitest';
import {
  FINDING_SEVERITIES,
  FINDING_STATES,
  FindingSchema,
  STEP_GATEWAY_KEYS,
  type StepContextPorts,
  type StepResult,
} from '../src/index.ts';

const ID = '01J00000000000000000000000';

describe('contracts/step (T-06-16, 02 §4)', () => {
  it('Finding: bước báo ra (không id), feedback có id + open/reopened; file / line được null (F07 R2)', () => {
    const reported = { file: 'src/a.ts', line: 12, severity: 'major', message: 'thiếu kiểm tra null', source: 'review' } as const;
    expect(FindingSchema.parse(reported)).toEqual(reported);
    expect(FindingSchema.parse({ ...reported, id: ID, state: 'reopened' }).state).toBe('reopened');
    expect(FindingSchema.parse({ file: null, line: null, severity: 'major', message: 'thiếu AC-1', source: 'check:unit' }).source).toBe('check:unit');
    for (const bad of [
      { ...reported, severity: 'blocker' },
      { ...reported, source: 'lint' },
      { ...reported, source: 'check:' },
      { ...reported, line: 0 },
      { ...reported, state: 'dismissed' },
      { ...reported, extra: 1 },
      { ...reported, message: '' },
    ]) {
      expect(FindingSchema.safeParse(bad).success).toBe(false);
    }
    expect(FINDING_SEVERITIES).toEqual(['critical', 'major', 'minor', 'info']);
    expect(FINDING_STATES).toContain('marked_resolved');
  });

  it('StepResult: failed bắt buộc findings; StepContextPorts có humanFeedback và 6 gateway', () => {
    const failed: StepResult = { status: 'failed', reason: 'step_failed', findings: [] };
    // @ts-expect-error findings bắt buộc khi failed (02 §4)
    const missing: StepResult = { status: 'failed', reason: 'step_failed' };
    expect([failed.status, missing.status]).toEqual(['failed', 'failed']);
    const ports: Pick<StepContextPorts, 'feedback' | 'humanFeedback'> = { humanFeedback: { approvalId: ID, comment: 'thêm test' } };
    expect(ports.humanFeedback?.comment).toBe('thêm test');
    expect([...STEP_GATEWAY_KEYS]).toEqual(['checks', 'git', 'human', 'decide', 'memory', 'review', 'artifacts', 'summary']);
  });
});
