// Cửa sổ khác vừa đổi cài đặt hoặc dữ liệu project (F16 R25, AC-16-23): main báo qua `window.aidev.window.onChanged`, cửa sổ này
// đọc lại dữ liệu đang hiện và áp ngôn ngữ, giao diện. Chỉ theo thao tác của người dùng nên đọc lại cả cache, khỏi phải
// liệt kê query nào phụ thuộc cài đặt. Không có bridge (vite dev, engine giả) → không làm gì.
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../engine/EngineProvider.tsx';
import { applyGeneralSettings } from '../screens/settings/apply.ts';

export function CrossWindowSync(): null {
  const engine = useEngine();
  const qc = useQueryClient();
  const { i18n } = useTranslation();
  useEffect(
    () =>
      globalThis.window.aidev?.window?.onChanged?.((what) => {
        void qc.invalidateQueries();
        if (what !== 'settings') return;
        engine.call('settings.get', {}).then(
          (s) => applyGeneralSettings(i18n, s.general),
          // Đọc lỗi: giữ ngôn ngữ, giao diện đang có; lần đổi sau áp lại.
          () => undefined,
        );
      }),
    [engine, qc, i18n],
  );
  return null;
}
