// Query / command project qua Engine API (F12 §6). Khoá cache `[tên API, input]`; command xong thì làm mới danh sách.
import type { ApiErrorCode, ApiInput, CommandName, Project } from '@aidev/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { reread } from '../../engine/reread.ts';
import { toApiError } from '../../engine/transport.ts';
import { useScreenId, useShell } from '../../shell/context.tsx';
import { useCoalescedTopic } from '../../shell/status/useCoalescedTopic.ts';
import { useScreenReturn } from '../../shell/useScreenReturn.ts';
import { type DiskUsageLoad, type DiskUsageView, diskUsagePollMs, diskUsageView } from './disk-usage-model.ts';

export function useProjects() {
  const engine = useEngine();
  return useQuery({ queryKey: ['projects.list', {}], queryFn: () => engine.call('projects.list', {}) });
}

export function useResolve(projectId: string | undefined) {
  const engine = useEngine();
  const input = projectId === undefined ? {} : { projectId };
  return useQuery({ queryKey: ['agents.resolve', input], queryFn: () => engine.call('agents.resolve', input) });
}

/** Vai trò gốc, cấp app và của project (F12 R6b, R6c); đọc lại mỗi lần mở (`.aidev/roles.yaml` đổi ngoài app). */
export function useProjectRoles(projectId: string) {
  const engine = useEngine();
  const input = { projectId };
  return useQuery({ queryKey: ['roles.list', input], queryFn: () => engine.call('roles.list', input), staleTime: 0 });
}

/** Nhịp đọc lại khi đang có file cấu hình hỏng: người dùng sửa ở ngoài app, sửa xong thì câu lỗi tự hết. */
const BROKEN_POLL_MS = 5_000;

/**
 * Cấu hình `.aidev/` đã hợp với bản nhóm, không project thì không đọc; đọc lại mỗi lần mở (file và bản nhóm đổi ngoài app). File hỏng
 * vừa được sửa xong thì đọc lại cả `agents.resolve`: kết quả cũ còn khoá agent theo ràng buộc chặt nhất.
 */
export function useProjectConfig(projectId: string | undefined) {
  const engine = useEngine();
  const qc = useQueryClient();
  const input = { projectId: projectId ?? '' };
  const query = useQuery({
    queryKey: ['project.config', input],
    queryFn: () => engine.call('project.config', input),
    enabled: projectId !== undefined,
    staleTime: 0,
    refetchInterval: (q) => (q.state.data?.problems?.length ? BROKEN_POLL_MS : false),
  });
  const read = query.data !== undefined;
  const broken = (query.data?.problems?.length ?? 0) > 0;
  const brokenProject = useRef<string | null>(null);
  useEffect(() => {
    if (!read || projectId === undefined) return;
    if (broken) brokenProject.current = projectId;
    else if (brokenProject.current === projectId) {
      brokenProject.current = null;
      void reread(qc, ['agents.resolve']);
    }
  }, [read, broken, projectId, qc]);
  return query;
}

/** Badge dùng chung (F12 R22, F01 R3b): danh sách project, sức khoẻ, cây session. */
const PROJECT_KEYS = ['projects.list', 'projects.health', 'session.tree'] as const;
/** Đọc từ cấu hình project: màn tin cậy, ràng buộc nhóm, vai trò và agent được chọn (F12 R7), cấu hình memory (R3b). */
const CONFIG_KEYS = ['project.trustInfo', 'project.config', 'roles.list', 'agents.resolve', 'memory.config'] as const;

/**
 * Lệnh thêm hay tin cậy project xong khi danh sách project đã mới, phần còn lại đọc lại sau: `agents.resolve` có thể phải mở tiến trình của agent
 * để đọc danh sách model, mất hàng chục giây ở máy chậm (T-05-63).
 */
const LIST_ONLY: ReadonlySet<CommandName> = new Set(['project.register', 'project.trust']);
type ConfigKey = (typeof PROJECT_KEYS | typeof CONFIG_KEYS)[number];
/** Lần chỉ đọc cấu hình (fetch, "Đọc lại") không đổi danh sách model của hãng, nên không bắt nút chờ `agents.resolve`, có khi tới 15 giây (T-12-70). */
const configOnly = (key: ConfigKey) => key !== 'agents.resolve';
const waitsFor = (name: CommandName) => (key: ConfigKey) => (LIST_ONLY.has(name) ? key === 'projects.list' : name !== 'project.fetch' || configOnly(key));

/**
 * Đọc lại mọi chỗ dùng cấu hình project, xong khi các mục `waits` đã mới; mục không chờ vẫn được đọc lại. Màn đã mở vẫn gắn, nên một phiên
 * chat mở trước đó cũng làm `agents.resolve` đang hoạt động.
 */
function useRefreshConfig(waits: (key: ConfigKey) => boolean): () => Promise<unknown> {
  const qc = useQueryClient();
  return () =>
    Promise.all([...PROJECT_KEYS, ...CONFIG_KEYS].map((k) => {
      const done = qc.invalidateQueries({ queryKey: [k] });
      return waits(k) ? done : undefined;
    }));
}

/**
 * Command làm thay đổi project → làm mới dữ liệu badge và màn tin cậy đang mở (commit cấu hình có thể đã đổi).
 * `project.fetch` lỗi cũng làm mới: engine ghi lần fetch lỗi để hiện "base có thể cũ" (F10 R1c).
 */
export function useProjectCommand<N extends Extract<CommandName, `project.${string}`>>(name: N) {
  const engine = useEngine();
  const qc = useQueryClient();
  const refresh = useRefreshConfig(waitsFor(name));
  return useMutation({
    mutationFn: (input: ApiInput<N>) => engine.call(name, input),
    onSuccess: async () => {
      await refresh();
    },
    onError: async () => {
      if (name === 'project.fetch') await refresh();
      // Engine từ chối vì ràng buộc nhóm vừa đổi → đọc lại để hiện đúng mục bị khoá.
      else if (name === 'project.update') await qc.invalidateQueries({ queryKey: ['project.config'] });
    },
  });
}

/**
 * Cấu hình của project không có remote (T-12-63): không có lần fetch nào để đọc lại, nên đọc branch base trên máy, chỉ dùng git cục bộ.
 * `project.trustInfo` tính và ghi lại trạng thái tin cậy (R2b). Mở Tổng quan hay quay lại màn này thì tự đọc, thấy lệnh đổi mới làm mới
 * các chỗ khác; `mutate` = người dùng bấm "Đọc lại".
 */
export function useLocalConfig({ id: projectId, trust }: Project) {
  const engine = useEngine();
  const refresh = useRefreshConfig(configOnly);
  const read = () => engine.call('project.trustInfo', { projectId });
  const opened = useQuery({
    queryKey: ['project.localConfig', { projectId }],
    queryFn: async () => {
      const { state } = await read();
      if (state !== trust.state) await refresh();
      return state;
    },
    staleTime: 0,
    gcTime: 0,
  });
  useScreenReturn(() => void opened.refetch());
  return useMutation({ mutationFn: read, onSuccess: refresh });
}

/** Đọc lại danh sách project và cây session khi biết bản đang có đã cũ (badge). */
export function useRefreshBadges(): () => void {
  const qc = useQueryClient();
  return useCallback(() => {
    for (const k of PROJECT_KEYS) void qc.invalidateQueries({ queryKey: [k] });
  }, [qc]);
}

export interface HealthRead {
  reading: boolean;
  readAt: number | null;
  errorCode: ApiErrorCode | null;
}

/**
 * Project với sức khoẻ và trạng thái tin cậy đọc lại mỗi lần mở chi tiết (R22): engine đọc lại danh tính git, `requires`,
 * bản nhóm. Danh sách trong bộ nhớ có thể cũ, ví dụ `session.create` vừa phát hiện lệnh đổi (`trust_required`) rồi người
 * dùng bấm "Mở màn tin cậy". Khác danh sách → làm mới badge. Đang đọc, đọc lỗi → bản đang có, và `reading` / `errorCode` để màn nói rõ;
 * `readAt` = giờ đọc của bản đó, `null` khi mới chỉ có bản trong danh sách.
 */
/** Sức khoẻ, tin cậy và địa chỉ `origin` cần xác nhận (F10 R5) của lần đọc sức khoẻ mới nhất. */
function withHealth({ originToConfirm: _, ...project }: Project, item: Pick<Project, 'health' | 'trust' | 'originToConfirm'>): Project {
  return { ...project, health: item.health, trust: item.trust, ...(item.originToConfirm && { originToConfirm: item.originToConfirm }) };
}

export function useFreshProject(project: Project): { project: Project; health: HealthRead } {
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
  return {
    project: item === undefined ? project : withHealth(project, item),
    health: { reading: q.isFetching, readAt: item === undefined ? null : q.dataUpdatedAt, errorCode: q.isError ? toApiError(q.error).code : null },
  };
}

/** Tin về session tới dồn dập khi session đang chạy: đọc lại danh sách project không quá một lần mỗi chừng này. */
export const LIST_REREAD_MS = 3_000;

/**
 * Engine hỏi branch mặc định của remote ngầm phía sau, sau khi tạo session (F12 R3, T-12-69), và không báo riêng khi có câu trả lời. Nên chỉ
 * với project còn chờ, và chỉ khi màn đang hiện: đọc lại danh sách lúc mở hay quay lại, và mỗi khi session của project này có tin mới.
 */
export function useLateBaseNotice({ id, baseUnconfirmed }: Project): void {
  const qc = useQueryClient();
  const waiting = useShell().activeScreen === useScreenId() && baseUnconfirmed === true;
  const news = useCoalescedTopic('sessions', 0, (n: number, e) => (waiting && e.projectId === id ? n + 1 : n), LIST_REREAD_MS);
  useEffect(() => {
    if (waiting) void reread(qc, ['projects.list', {}]);
  }, [qc, id, news, waiting]);
}

/**
 * Dung lượng worktree và cache dùng chung (F12 R3d, T-12-32): engine trả ngay số đã biết hoặc `measuring`; còn đang đo
 * thì hỏi lại (`diskUsagePollMs`), component gỡ thì thôi. "Đo lại" gửi `refresh` và đặt kết quả vào cache của query.
 */
export function useDiskUsage(projectId: string): { view: DiskUsageView; remeasure: { run: () => void; pending: boolean; errorCode: ApiErrorCode | null } } {
  const engine = useEngine();
  const qc = useQueryClient();
  const key = ['project.diskUsage', { projectId }];
  const q = useQuery({
    queryKey: key,
    queryFn: () => engine.call('project.diskUsage', { projectId }),
    staleTime: 0,
    refetchInterval: (query) => diskUsagePollMs(query.state.data),
  });
  const m = useMutation({
    mutationFn: () => engine.call('project.diskUsage', { projectId, refresh: true }),
    onSuccess: (out) => qc.setQueryData(key, out),
  });
  const load: DiskUsageLoad = q.isPending ? { status: 'pending' } : q.isError ? { status: 'error', code: toApiError(q.error).code } : { status: 'ok', data: q.data };
  return {
    view: diskUsageView(load),
    remeasure: { run: () => m.mutate(), pending: m.isPending, errorCode: m.isError ? toApiError(m.error).code : null },
  };
}
