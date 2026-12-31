// Mục Jev của thanh trạng thái Phase 2 (F16 R7; T-16-34): `Jev tắt` / `Jev bật · N lần hôm nay` / `Jev shadow`.
// Jev bật / tắt theo project (F12 R19): chế độ hiện hành của project đang chọn = `settings.decisions` (từ `projects.list`)
// sau ràng buộc nhóm `restrict.decisions: deny` (`project.config`, chỉ đọc khi project bật), như engine tính
// (`effectiveDecisionsMode`). Số lần hôm nay = `decisions.status.usageDay.calls` (mọi project, giờ địa phương).
// `decisions.status` kiểm khoá bằng `GET /v1/models` mỗi lần đọc, nên chỉ đọc khi Jev bật, và làm mới theo topic
// `sessions` (quyết định chỉ có trong session), gộp tối đa một lần mỗi `JEV_REFRESH_MS`; không poll (R8).
import { DEFAULT_PROJECT_DECISIONS_SETTINGS, effectiveDecisionsMode, type Project } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { reread } from '../../engine/reread.ts';

/** Khoảng gộp tối thiểu giữa hai lần đọc lại `decisions.status` khi có event `sessions`. */
export const JEV_REFRESH_MS = 5000;

export interface JevStatus {
  mode: 'off' | 'on' | 'shadow';
  /** Số lần gọi Jev hôm nay; `null` = chưa đọc được (hoặc Jev không bật). */
  callsToday: number | null;
  /** Bật nhưng nhóm chặn (`restrict.decisions: deny`) → `off`. */
  teamDenied: boolean;
  /** Project đang chọn đặt Jev khác mặc định (bật hoặc shadow) → bấm mở Projects › tab Agent (R7). */
  overridden: boolean;
}

export function useJevStatus(project: Project | undefined): JevStatus {
  const engine = useEngine();
  const qc = useQueryClient();
  const settings = project?.settings.decisions ?? DEFAULT_PROJECT_DECISIONS_SETTINGS;
  const projectId = project?.id ?? null;
  const config = useQuery({
    // Cùng khoá với `useProjectConfig` (màn Projects) nên dùng chung dữ liệu.
    queryKey: ['project.config', { projectId }],
    queryFn: () => engine.call('project.config', { projectId: projectId ?? '' }),
    enabled: projectId !== null && settings.mode === 'on',
  });
  const teamDenied = settings.mode === 'on' && config.data?.teamConstraints.restrict.decisions === 'deny';
  const mode = effectiveDecisionsMode(settings, teamDenied);
  const status = useQuery({ queryKey: ['decisions.status', {}], queryFn: () => engine.call('decisions.status', {}), enabled: mode === 'on' });

  useEffect(() => {
    if (mode !== 'on') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let last = Date.now();
    const off = engine.subscribe('sessions', () => {
      if (timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        last = Date.now();
        void reread(qc, ['decisions.status']);
      }, Math.max(0, last + JEV_REFRESH_MS - Date.now()));
    });
    return () => {
      off();
      if (timer !== null) clearTimeout(timer);
    };
  }, [engine, qc, mode]);

  return {
    mode,
    callsToday: mode === 'on' ? (status.data?.usageDay.calls ?? null) : null,
    teamDenied,
    overridden: project !== undefined && (settings.mode !== DEFAULT_PROJECT_DECISIONS_SETTINGS.mode || settings.shadow !== DEFAULT_PROJECT_DECISIONS_SETTINGS.shadow),
  };
}
