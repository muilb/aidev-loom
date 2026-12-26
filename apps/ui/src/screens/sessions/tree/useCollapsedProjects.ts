// Thư mục project đang thu gọn, nhớ giữa các lần mở app qua `ui.collapsedProjects` (F01 R3, AC-01-08).
// Đọc `settings.get`, ghi `settings.update({ui: {collapsedProjects}})`; giao diện đổi ngay, không chờ engine.
import type { Id } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';

export const SETTINGS_KEY = ['settings.get'] as const;

/** Thu / bung chỉ trong cửa sổ này, không lưu (cửa sổ project chỉ có một thư mục, F16 R24, R25). */
export function useLocalCollapsed(): { collapsed: ReadonlySet<Id>; toggle(projectId: Id): void } {
  const [collapsed, setCollapsed] = useState<ReadonlySet<Id>>(new Set());
  const toggle = useCallback((id: Id) => setCollapsed((cur) => new Set(cur.has(id) ? [...cur].filter((x) => x !== id) : [...cur, id])), []);
  return { collapsed, toggle };
}

export function useCollapsedProjects(): { collapsed: ReadonlySet<Id>; toggle(projectId: Id): void } {
  const engine = useEngine();
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: SETTINGS_KEY, queryFn: () => engine.call('settings.get', {}) });
  // Thay đổi cục bộ chưa được engine xác nhận (null = theo cài đặt).
  const [local, setLocal] = useState<readonly Id[] | null>(null);
  const ids = local ?? settings.data?.ui.collapsedProjects ?? [];
  const collapsed = useMemo(() => new Set(ids), [ids]);

  const toggle = useCallback(
    (projectId: Id) => {
      const next = collapsed.has(projectId) ? [...collapsed].filter((x) => x !== projectId) : [...collapsed, projectId];
      setLocal(next);
      engine.call('settings.update', { ui: { collapsedProjects: next } }).then(
        (s) => {
          qc.setQueryData(SETTINGS_KEY, s);
          setLocal(null);
        },
        // Không lưu được: giữ trạng thái trên màn hình cho phiên này (không chặn người dùng).
        () => {},
      );
    },
    [collapsed, engine, qc],
  );

  return { collapsed, toggle };
}
