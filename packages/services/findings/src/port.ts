// Cài đặt `FindingsPort` của lõi (02 §10.3, ADR-014 §2): `engine-host` nối vào `KernelRuntime.findings`.
import type { Db } from '@aidev/contracts';
import type { FindingsPort } from '@aidev/kernel';
import { isAccepted } from './accepted.ts';
import { feedbackWrite, readFeedback } from './feedback.ts';
import { findingsWrite } from './lifecycle.ts';
import { isStuck } from './stuck.ts';

export interface FindingsDeps {
  db: Db;
  now?: () => number;
}

export function createFindingsPort(d: FindingsDeps): FindingsPort {
  const now = d.now ?? Date.now;
  return {
    applyFindings: (sr, reported, scope) => findingsWrite(sr, reported, scope, now),
    selectFeedback: (from, stepRunId, wholeStep) => feedbackWrite(from, stepRunId, wholeStep),
    stuck: (sr) => isStuck(d.db, sr),
    accepted: (sr, reported) => isAccepted(d.db, sr, reported),
    feedback: (stepRunId) => readFeedback(d.db, stepRunId),
  };
}
