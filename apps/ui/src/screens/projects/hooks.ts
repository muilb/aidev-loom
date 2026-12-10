// Query / command project qua Engine API (F12 §6). Khoá cache `[tên API, input]`; command xong thì làm mới danh sách.
import type { ApiInput, CommandName } from '@aidev/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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

/** Command làm thay đổi project → làm mới `projects.list`, `projects.health`, cây session (badge dùng chung, F01 R3b). */
export function useProjectCommand<N extends Extract<CommandName, `project.${string}`>>(name: N) {
  const engine = useEngine();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ApiInput<N>) => engine.call(name, input),
    onSuccess: async () => {
      await Promise.all(['projects.list', 'projects.health', 'session.tree'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
    },
  });
}
