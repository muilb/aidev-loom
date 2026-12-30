// Ghép project trên máy này với project trên trạm (F17 R3, AC-17-24). Xem danh sách không gửi gì về project; chỉ tạo mới mới gửi
// ký hiệu, tên và địa chỉ repo.
import { ApiFailure, type ApiInput, type ApiOutput, apiError, redactSecrets, repoKey, stationRepoUrl } from '@aidev/contracts';
import type { PlanStore } from '@aidev/service-board-plan';
import type { Connection } from '@aidev/service-station-link';
import type { BoardCache } from './cache.ts';
import { created, type Send } from './edits.ts';
import type { BoardDeps, BoardServices, LocalProject } from './ports.ts';
import { stationRecorder } from './record.ts';

const notFound = (reason: string): ApiFailure => new ApiFailure(apiError('not_found', 'Không có project', { reason }));

export function createProjectLinks({ events }: BoardServices, deps: BoardDeps, connection: Connection, send: Send, { cache, plans }: { cache: BoardCache; plans: PlanStore }) {
  const record = stationRecorder(events);

  function local(projectId: string): LocalProject {
    const p = deps.projects.get(projectId);
    if (!p) throw notFound('project_not_found');
    return p;
  }

  /** Mã project trên trạm sẽ ghép; tạo mới nếu người dùng chọn vậy. */
  async function resolve(target: NonNullable<ApiInput<'board.linkProject'>['target']>, remote: string | null): Promise<string> {
    if ('stationProjectId' in target) {
      const items = await connection.use((c) => c.projects());
      if (!items.some((p) => p.id === target.stationProjectId)) throw notFound('station_project_not_found');
      return target.stationProjectId;
    }
    const url = stationRepoUrl(remote);
    const input = {
      key: target.newKey, name: target.name,
      repoUrl: url !== null && redactSecrets(url) === url ? url : null,
    };
    return created(await send('project.create', input));
  }

  return {
    async list(projectId: string): Promise<ApiOutput<'board.projects'>> {
      const { remote, linkedId } = local(projectId);
      const items = await connection.use((c) => c.projects());
      // Mã đã ghép không còn trên trạm (nối sang trạm khác) → coi như chưa ghép.
      if (items.some((p) => p.id === linkedId)) return { items, linkedId, suggestedId: null };
      const key = repoKey(remote);
      const same = items.filter((p) => key !== null && repoKey(p.repoUrl) === key);
      return { items, linkedId: null, suggestedId: same.length === 1 ? (same[0]?.id ?? null) : null };
    },

    async link({ projectId, target }: ApiInput<'board.linkProject'>): Promise<void> {
      const { remote, linkedId } = local(projectId);
      if (target === null && linkedId === null) return;
      events.assertWritable();
      const next = target === null ? null : await resolve(target, remote);
      const payload = next === null ? { change: 'project_unlinked' as const, projectId } : { change: 'project_linked' as const, projectId, stationProjectId: next };
      record(payload, () => {
        const before = deps.projects.get(projectId)?.linkedId ?? null;
        // Gỡ project trong lúc chờ trạm: bỏ cả dòng audit.
        if (!deps.projects.link(projectId, next)) throw notFound('project_not_found');
        cache.forget(projectId);
        // Bản nháp nói về thẻ của project cũ trên trạm (R37). Ghép lại đúng project đó thì giữ.
        if (before !== next) plans.forget(projectId);
      });
    },
  };
}
