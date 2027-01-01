// Gateway của `StepContext` (02 §4) chưa có feature chủ cài đặt: mọi lời gọi ném `unsupported` (T-06-16). Feature chủ
// thay từng gateway khi nối bản thật: checks (F08 T-08-05), git (F10 T-10-09), human (F09 T-09-02), decide (F14 T-14-05),
// memory (F15 T-15-10), review (F07 T-07-09), artifacts.
import { ApiFailure, apiError, type StepGatewayAt, type StepGateways } from '@aidev/contracts';

const failure = (gateway: keyof StepGateways, owner: string) =>
  new ApiFailure(apiError('unsupported', `${gateway} chưa có ở bản này (${owner})`, { reason: 'step_gateway_unsupported', details: { gateway } }));
function unsupported(gateway: keyof StepGateways, owner: string): never {
  throw failure(gateway, owner);
}
/** Bản async: trả promise bị từ chối (không ném đồng bộ). */
const reject = (gateway: keyof StepGateways, owner: string) => () => Promise.reject(failure(gateway, owner));

/** Bộ gateway rỗng; cùng một bộ cho mọi step run vì không giữ trạng thái. */
export const UNSUPPORTED_STEP_GATEWAYS: StepGateways = {
  checks: { run: reject('checks', 'F08') },
  git: { commit: reject('git', 'F10'), baseStatus: reject('git', 'F10'), pushAndPr: reject('git', 'F10') },
  human: {
    requestApproval: () => unsupported('human', 'F09'),
    requestInput: () => unsupported('human', 'F09'),
    outcome: () => unsupported('human', 'F09'),
  },
  decide: { ask: reject('decide', 'F14'), recordHuman: () => unsupported('decide', 'F14') },
  memory: { select: reject('memory', 'F15') },
  review: {
    target: reject('review', 'F07'), diff: reject('review', 'F07'), files: reject('review', 'F07'),
    seen: () => unsupported('review', 'F07'), open: () => unsupported('review', 'F07'), merge: () => unsupported('review', 'F07'),
  },
  artifacts: { write: reject('artifacts', 'F06') },
  summary: { session: reject('summary', 'F06') },
};

export function unsupportedStepGateways(_at: StepGatewayAt): StepGateways {
  return UNSUPPORTED_STEP_GATEWAYS;
}
