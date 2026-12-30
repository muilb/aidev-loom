// Project riêng của màn Workflows, Memory, Audit (F16 R5, AC-16-03; T-16-19). Màn chưa chọn riêng → theo project đang chọn;
// đổi ở màn chỉ ghi `ui.<màn>.projectId`, không gọi `selectProject` nên project đang chọn và thanh trạng thái giữ nguyên.
// Project đã gỡ khỏi app (F12 R4) coi như chưa chọn; không đọc được danh sách project thì giữ nguyên id.
import type { Project } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { useScreenId, useShell, type ShellApi } from '../context.tsx';
import { isProjectScreen, type ProjectScreen } from '../layout-state.ts';

export interface ScreenProject {
  /** Project của màn; `null` = chưa chọn project nào. */
  projectId: string | null;
  /** `null` = về lại theo project đang chọn. */
  setProjectId(id: string | null): void;
  /** Màn đang theo project đang chọn (chưa chọn riêng). */
  followsSelected: boolean;
}

/** Danh sách project, chung cache với thanh trạng thái. `undefined` = đang đọc hoặc đọc lỗi. */
export function useProjectList(): readonly Project[] | undefined {
  const engine = useEngine();
  const list = useQuery({ queryKey: ['projects.list'], queryFn: () => engine.call('projects.list', {}) });
  return list.data?.items.map((i) => i.project);
}

const presentIn = (projects: readonly Project[] | undefined, id: string | null | undefined): string | null =>
  id && (projects === undefined || projects.some((p) => p.id === id)) ? id : null;

/** Project chọn riêng ở màn. Cửa sổ project luôn là project của cửa sổ (R24), không đọc project riêng của màn. */
const ownProject = (shell: ShellApi, screen: ProjectScreen, projects: readonly Project[] | undefined): string | null =>
  shell.windowKind === 'project' ? null : presentIn(projects, shell.state.extras[screen]?.projectId);

/** Project mà thanh trạng thái nói tới: của bảng đang xem khi ở màn Bảng việc, màn khác thì project đang chọn (R5, R7). Chỉ để hiện. */
export function shownProjectId(shell: ShellApi, projects: readonly Project[] | undefined): string | null {
  return (shell.activeScreen === 'board' ? ownProject(shell, 'board', projects) : null) ?? shell.selectedProjectId;
}

export function useScreenProject(): ScreenProject {
  const screen = useScreenId();
  const shell = useShell();
  const projects = useProjectList();
  if (!isProjectScreen(screen)) throw new Error(`useScreenProject(): màn "${screen}" không có project riêng`);
  const own = ownProject(shell, screen, projects);
  return {
    projectId: own ?? presentIn(projects, shell.selectedProjectId),
    setProjectId: (projectId) => shell.setExtra({ [screen]: { projectId } }),
    followsSelected: own === null,
  };
}
