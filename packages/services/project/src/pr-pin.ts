// Chốt base của session bắt đầu từ một PR (F10 R18; T-10-57): code lấy ở commit cuối của PR, so với điểm rẽ của nó; cấu hình lấy ở branch base
// của project, không theo PR và không theo branch mà PR nhắm tới.
import { ApiFailure, apiError, type PR_SOURCE_CHANGED } from '@aidev/contracts';
import type { ProjectGatePinned, PrTarget } from '@aidev/kernel';
import type { ProjectRow } from './store.ts';
import { type WorkspacePrecheckPort, block } from './workspace-precheck.ts';

const MOVED: (typeof PR_SOURCE_CHANGED)[number] = 'pr_head_moved';

/** `pinBase`: chốt branch base mặc định của project (fetch, ghi mốc fetch của project). */
export async function pinPr(port: WorkspacePrecheckPort, row: ProjectRow, pr: PrTarget, pinBase: () => Promise<ProjectGatePinned>): Promise<ProjectGatePinned> {
  const config = await pinBase();
  if (config.blocked || !config.pin) return config;
  const { baseSha: configSha, baseBranch, projectBase, fetchedAt, fetchStale } = config.pin;
  // Bản cấu hình phải là bản nhóm vừa tải: không dùng base trên máy hay bản cũ thay cho nó.
  if (!projectBase || fetchStale) return { blocked: block('base_unavailable', `Chưa tải được origin/${baseBranch} để đọc cấu hình của project`, { baseBranch }) };
  const { number, headSha, targetBranch } = pr;
  const head = await port.prHead({ repo: row.path, number, headSha, targetBranch });
  if ('moved' in head) return { blocked: new ApiFailure(apiError('conflict', `PR #${number} đã có commit mới`, { reason: MOVED })) };
  if ('error' in head) return { blocked: block('base_unavailable', head.message, { baseBranch: targetBranch }) };
  return {
    blocked: null,
    pin: { baseSha: head.baseSha, baseBranch: targetBranch, baseRef: `origin/${targetBranch}`, ...(fetchedAt === undefined ? {} : { fetchedAt }), projectBase, fromPr: { ...pr, configSha } },
  };
}
