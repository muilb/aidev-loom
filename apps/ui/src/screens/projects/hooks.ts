// Query / command project qua Engine API (F12 §6). Khoá cache `[tên API, input]`; command xong thì làm mới danh sách.
import type { ApiInput, CommandName, Project } from '@aidev/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect } from 'react';
import { useEngine } from '../../engine/EngineProvider.tsx';

export function useProjects() {
  const engine = useEngine();
  return useQuery({ queryKey: ['projects.list', {}], queryFn: () => engine.call('projects.list', {}) });
}

export function useResolve(projectId: string | undefined) {
  const engine = useEngine();
  const input = projectId === undefined ? {} : { projectId };
  return useQuery({ queryKey: ['agents.resolve', input], queryFn: () => engine.call('agents.resolve', input) });
}

/** Badge dùng chung (F12 R22, F01 R3b): danh sách project, sức khoẻ, cây session. */
const PROJECT_KEYS = ['projects.list', 'projects.health', 'session.tree'] as const;

/**
 * Command làm thay đổi project → làm mới dữ liệu badge và màn tin cậy đang mở (commit cấu hình có thể đã đổi).
 * `project.fetch` lỗi cũng làm mới: engine ghi lần fetch lỗi để hiện "base có thể cũ" (F10 R1c).
 */
export function useProjectCommand<N extends Extract<CommandName, `project.${string}`>>(name: N) {
  const engine = useEngine();
  const qc = useQueryClient();
  const refresh = () => Promise.all([...PROJECT_KEYS, 'project.trustInfo'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  return useMutation({
    mutationFn: (input: ApiInput<N>) => engine.call(name, input),
    onSuccess: async () => {
      await refresh();
    },
    onError: async () => {
      if (name === 'project.fetch') await refresh();
    },
  });
}

/** Đọc lại danh sách project và cây session khi biết bản đang có đã cũ (badge). */
export function useRefreshBadges(): () => void {
  const qc = useQueryClient();
  return useCallback(() => {
    for (const k of PROJECT_KEYS) void qc.invalidateQueries({ queryKey: [k] });
  }, [qc]);
}

/**
 * Project với sức khoẻ và trạng thái tin cậy đọc lại mỗi lần mở chi tiết (R22): engine đọc lại danh tính git, `requires`,
 * bản nhóm. Danh sách trong bộ nhớ có thể cũ, ví dụ `session.create` vừa phát hiện lệnh đổi (`trust_required`) rồi người
 * dùng bấm "Mở màn tin cậy". Khác danh sách → làm mới badge. Đọc lỗi / chưa có → bản trong danh sách.
 */
export function useFreshProject(project: Project): Project {
  const engine = useEngine();
  const qc = useQueryClient();
  const input = { projectId: project.id };
  const q = useQuery({ queryKey: ['projects.health', input], queryFn: () => engine.call('projects.health', input), staleTime: 0 });
  const item = q.data?.items.find((i) => i.projectId === project.id);
  const same = item === undefined || JSON.stringify([item.health, item.trust]) === JSON.stringify([project.health, project.trust]);
  useEffect(() => {
    if (!same) for (const k of ['projects.list', 'session.tree']) void qc.invalidateQueries({ queryKey: [k] });
    // Một lần cho mỗi lần đọc sức khoẻ, không lặp theo danh sách.
  }, [q.dataUpdatedAt]);
  return item === undefined ? project : { ...project, health: item.health, trust: item.trust };
}
