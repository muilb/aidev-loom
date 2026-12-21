// Đọc / ghi cài đặt app qua Engine API (`settings.get`, `settings.update`, F12 §6). Một khoá cache cho cả UI:
// `['settings.get', {}]` (cùng dạng `[tên API, input]` với các query khác của luồng D).
import { settingsView, type AppSettings, type SettingsPatch, type SettingsView } from '@aidev/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEngine } from '../../engine/EngineProvider.tsx';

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
