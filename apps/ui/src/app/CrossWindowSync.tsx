// Cửa sổ khác vừa đổi cài đặt hoặc dữ liệu project (F16 R25, AC-16-23): main báo qua `window.aidev.window.onChanged`, cửa sổ này
// đọc lại dữ liệu đang hiện và áp ngôn ngữ, giao diện. Chỉ theo thao tác của người dùng nên đọc lại cả cache, khỏi phải
// liệt kê query nào phụ thuộc cài đặt. Project bị gỡ ở cửa sổ khác thì bản nháp của nó ở đây cũng bỏ (F12 R25, T-12-57): không còn
// chỗ nào mở được nó, mà lúc thoát app vẫn bị hỏi. Không có bridge (vite dev, engine giả) → không làm gì.
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../engine/EngineProvider.tsx';
import { applyGeneralSettings } from '../screens/settings/apply.ts';
import { type DraftStore, useDraftStore } from '../shell/drafts.ts';

/** Chỉ xét project có bản nháp trước lúc hỏi; đọc danh sách lỗi → giữ nguyên mọi bản nháp. */
async function dropRemovedProjects(engine: ReturnType<typeof useEngine>, drafts: DraftStore): Promise<void> {
  const ids = Object.keys(drafts.byProject());
  if (ids.length === 0) return;
  const { items } = await engine.call('projects.list', {});
  const left = new Set<string>(items.map(({ project }) => project.id));
  for (const id of ids) if (!left.has(id)) drafts.clear(`projects/${id}`);
}

export function CrossWindowSync(): null {
  const engine = useEngine();
  const qc = useQueryClient();
  const { i18n } = useTranslation();
  const drafts = useDraftStore();
  useEffect(
    () => {
      return globalThis.window.aidev?.window?.onChanged?.((what) => {
        void qc.invalidateQueries();
        if (what === 'projects') return void dropRemovedProjects(engine, drafts).catch(() => undefined);
        engine.call('settings.get', {}).then(
          (s) => applyGeneralSettings(i18n, s.general),
          // Đọc lỗi: giữ ngôn ngữ, giao diện đang có; lần đổi sau áp lại.
          () => undefined,
        );
      });
    },
    [engine, qc, i18n, drafts],
  );
  return null;
}
