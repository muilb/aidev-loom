// Gateway giả của StepContext (02 §4, T-06-16) cho test step type: gọi tới là lỗi test.
import type { StepGateways } from '@aidev/contracts';

const fail = (name: string) => () => {
  throw new Error(`test: ${name} không được gọi`);
};
export const NO_GATEWAYS: StepGateways = {
  checks: { run: fail('checks.run') },
  git: { commit: fail('git.commit'), baseStatus: fail('git.baseStatus'), pushAndPr: fail('git.pushAndPr') },
  human: { requestApproval: fail('human.requestApproval'), requestInput: fail('human.requestInput'), outcome: fail('human.outcome') },
  decide: { ask: fail('decide.ask'), recordHuman: fail('decide.recordHuman') },
  memory: { select: fail('memory.select') },
  review: { target: fail('review.target'), seen: fail('review.seen'), diff: fail('review.diff'), files: fail('review.files'), open: fail('review.open'), merge: fail('review.merge') },
  artifacts: { write: fail('artifacts.write') },
  summary: { session: fail('summary.session') },
};
