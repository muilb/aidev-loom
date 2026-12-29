// Ghép project trên máy này với project trên trạm (F17 R3, AC-17-24). Xem danh sách không gửi gì về project; chỉ tạo mới mới gửi
// ký hiệu, tên và địa chỉ repo.
import { ApiFailure, type ApiInput, type ApiOutput, apiError, redactSecrets, STATION_LIMITS } from '@aidev/contracts';
import { newId } from '@aidev/kernel';
import type { BoardCache } from './cache.ts';
import type { Connection } from './connection.ts';
import type { BoardDeps, BoardServices, LocalProject } from './ports.ts';
import { stationRecorder } from './record.ts';
import { repoKey, stationRepoUrl } from './repo-url.ts';

const notFound = (reason: string): ApiFailure => new ApiFailure(apiError('not_found', 'Không có project', { reason }));

export function createProjectLinks({ events }: BoardServices, deps: BoardDeps, connection: Connection, cache: BoardCache) {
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
      key: target.newKey, name: redactSecrets(target.name).slice(0, STATION_LIMITS.name),
      repoUrl: url !== null && redactSecrets(url) === url ? url : null,
    };
    const { createdId } = await connection.use((c) => c.command(newId(), 'project.create', input));
    if (createdId === undefined) throw new ApiFailure(apiError('internal', 'Trạm trả lời không đúng', { reason: 'station_reply' }));
    return createdId;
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
      const { link } = deps.projects;
      if (!link) throw new ApiFailure(apiError('unsupported', 'Engine chưa nối phần ghi project', { reason: 'not_configured' }));
      const { remote, linkedId } = local(projectId);
      if (target === null && linkedId === null) return;
      events.assertWritable();
      const next = target === null ? null : await resolve(target, remote);
      const payload = next === null ? { change: 'project_unlinked' as const, projectId } : { change: 'project_linked' as const, projectId, stationProjectId: next };
      record(payload, () => {
        link(projectId, next);
        cache.forget(projectId);
      });
    },
  };
}
