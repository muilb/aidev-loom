// Khung rỗng cho step type Phase 2 (T-06-09, kế hoạch Phase 2 §6 làn N-b): đăng ký đủ id để validate workflow và
// `implement.yaml` chạy được trước khi luồng của feature chủ xong. Mỗi luồng thay thư mục step của mình bằng cài đặt thật.
import type { StepResult, StepType } from '@aidev/kernel';

/** Step type Phase 2 chưa cài đặt và task của feature chủ thay khung (02 §4). */
export const PHASE2_SKELETON_OWNERS = {
  check: 'F08',
  policy: 'F08',
  approval: 'F09',
  input: 'F09',
  'git.commit': 'F10',
  'git.pr': 'F10',
  decide: 'F14',
} as const;
export type SkeletonStepId = keyof typeof PHASE2_SKELETON_OWNERS;

/**
 * Step type khung: `parseConfig` tạm nhận mọi `with` (contracts của feature chủ chưa có), `run` trả
 * `failed: internal_error` "chưa cài đặt". `defaults` tạm (không tự chạy lại, không ghi workspace); feature chủ đặt giá trị thật.
 */
export function skeletonStep(id: SkeletonStepId): StepType<unknown, never> {
  const owner = PHASE2_SKELETON_OWNERS[id];
  return {
    id,
    parseConfig: (raw) => raw,
    defaults: { timeoutMin: 60, resumable: false, writes: false },
    run: (): Promise<StepResult<never>> =>
      Promise.resolve({ status: 'failed', reason: 'internal_error', findings: [], message: `step type ${id} chưa cài đặt (${owner}, Phase 2)` }),
  };
}
