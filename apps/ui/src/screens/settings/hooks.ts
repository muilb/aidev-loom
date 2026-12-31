// Đọc / ghi cài đặt app qua Engine API (`settings.get`, `settings.update`, F12 §6). Một khoá cache cho cả UI:
// `['settings.get', {}]` (cùng dạng `[tên API, input]` với các query khác của luồng D).
import { settingsView, type AppSettings, type RoleDefinition, type SettingsPatch, type SettingsView } from '@aidev/contracts';
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { usesRole } from './custom-role-model.ts';

export const SETTINGS_QUERY_KEY = ['settings.get', {}] as const;

export function useSettings() {
  const engine = useEngine();
  return useQuery({ queryKey: SETTINGS_QUERY_KEY, queryFn: () => engine.call('settings.get', {}) });
}

/**
 * `settings.update`: engine trả toàn bộ cài đặt mới (không kèm `agentDefaults` / `agentRoleSources`) → ghi ngay vào
 * cache, giữ `agentDefaults` đã đọc và tính lại cờ mặc định / đã sửa; rồi đọc lại `settings.get` để khớp engine.
 */
export function useUpdateSettings() {
  const engine = useEngine();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: SettingsPatch) => engine.call('settings.update', patch),
    onSuccess: (next: AppSettings) => {
      qc.setQueryData<SettingsView>(SETTINGS_QUERY_KEY, (prev) => ({ ...settingsView(next), ...(prev ? { agentDefaults: prev.agentDefaults } : {}) }));
      // Tiền tố chung: cây session và khung chat đọc `settings.get` với khoá không có input.
      void qc.invalidateQueries({ queryKey: ['settings.get'] });
    },
  });
}

/**
 * `role.save` / `role.remove` (vai trò tuỳ chỉnh cấp app, F12 R6c; T-12-35). Xong thì đọc lại danh sách vai trò, cài đặt
 * (`agents.customRoles`) và kết quả resolve (vai trò mới có ở R7).
 */
export function useRoleMutations() {
  const engine = useEngine();
  const qc = useQueryClient();
  // Chờ `roles.list` đọc lại rồi mới coi là lưu xong: bản nháp của chuỗi bỏ lúc đó, không nháy về chuỗi cũ.
  const refresh = () => {
    for (const key of ['settings.get', 'agents.resolve']) void qc.invalidateQueries({ queryKey: [key] });
    return qc.invalidateQueries({ queryKey: ['roles.list'] });
  };
  const save = useMutation({ mutationFn: (def: RoleDefinition) => engine.call('role.save', def), onSuccess: refresh });
  const remove = useMutation({ mutationFn: (id: string) => engine.call('role.remove', { id }), onSuccess: refresh });
  return { save, remove };
}

/**
 * Workflow cấp app (built-in, của người dùng) có bước dùng vai trò `id`, để cảnh báo trước khi xoá (R6c). `roles.list` chỉ trả
 * số đếm nên đọc từng workflow; chỉ chạy khi hộp xoá mở và vai trò đang được dùng.
 */
export function useWorkflowsUsing(id: string, enabled: boolean) {
  const engine = useEngine();
  return useQuery({
    queryKey: ['roles.workflowsUsing', id],
    enabled,
    staleTime: 0,
    queryFn: async () => {
      const { items } = await engine.call('workflow.list', {});
      const read = async (w: (typeof items)[number]) => ({ id: w.id, title: w.title, uses: usesRole((await engine.call('workflow.get', { id: w.id, source: w.source })).workflow, id) });
      return (await Promise.all(items.map(read))).filter((w) => w.uses).map(({ id: wid, title }) => ({ id: wid, title }));
    },
  });
}

const JEV_STATUS_KEY = ['decisions.status', {}] as const;
/** Số lần đọc `decisions.status` đã xong lúc lưu cài đặt Jev gần nhất. */
const JEV_READS_BEFORE_SAVE = ['jev.readsBeforeSave'];
const jevReads = (qc: QueryClient) => qc.getQueryState(JEV_STATUS_KEY)?.dataUpdateCount ?? 0;

/** Vừa lưu cài đặt Jev: kết quả kiểm khoá đang có thuộc cài đặt cũ, bỏ và kiểm lại. */
export function recheckJev(qc: QueryClient): void {
  // Không ai theo dõi mốc này: giữ lâu bằng kết quả, để kết quả cũ không hiện lại khi mốc bị dọn.
  qc.setQueryDefaults(JEV_READS_BEFORE_SAVE, { gcTime: Infinity });
  qc.setQueryData(JEV_READS_BEFORE_SAVE, jevReads(qc));
  void qc.invalidateQueries({ queryKey: JEV_STATUS_KEY });
}

/**
 * `decisions.status` của màn Jev (F12 R18). Mỗi lần đọc là một lần gọi mạng để kiểm khoá, nên mở màn thì hiện ngay kết quả lần trước (`shown`)
 * kèm giờ đọc, rồi đọc lại phía sau. Kết quả đọc trước lần lưu cài đặt gần nhất, hay lần đọc cuối bị lỗi → `shown` vắng.
 * Rời màn bao lâu thì kết quả vẫn còn, vì thanh trạng thái luôn theo dõi cùng khoá (`useJevStatus`).
 */
export function useJevConnection() {
  const engine = useEngine();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: JEV_STATUS_KEY, queryFn: () => engine.call('decisions.status', {}), refetchOnMount: 'always' });
  const current = jevReads(qc) > (qc.getQueryData<number>(JEV_READS_BEFORE_SAVE) ?? 0);
  return { q, shown: q.isSuccess && current ? q.data : undefined };
}

/** Trong lúc engine đọc danh sách model lần đầu (`modelsPending`), hỏi lại sau mỗi khoảng này. */
export const MODELS_POLL_MS = 1_000;

/**
 * `providers.status` cho các ô chọn agent. Engine trả ngay bản đã nhớ rồi đọc lại ở phía sau (F12 R6), nên mỗi lần mở màn đọc lại một lần;
 * trong lúc đó vẫn hiện bản đang có.
 */
export function useProviders() {
  const engine = useEngine();
  return useQuery({
    queryKey: ['providers.status', {}],
    queryFn: () => engine.call('providers.status', {}),
    staleTime: 0,
    refetchInterval: (q) => (q.state.data?.items.some((p) => p.modelsPending) ? MODELS_POLL_MS : false),
  });
}
