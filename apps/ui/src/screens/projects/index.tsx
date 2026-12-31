// Màn Projects (F12 §4.1, §5; T-12-06): danh sách + badge (R22), thêm project (R1, R2), chi tiết theo tab (R23).
// Gắn khung (F16): project đang mở = `useScreenLocation()` (khung nhớ, lùi / tiến, lưu `ui.projects`); tab =
// `useScreenExtra('projects')`; danh sách vào sidebar của màn (F16 R2). Mở từ chỗ khác (R24: ⚠ / ⚙ trong cây,
// thanh trạng thái) bằng `navigate('projects', projectId)`. Màn KHÔNG tự ghi `ui.projects`.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RenderGuard } from '../../components/RenderGuard.tsx';
import { toApiError } from '../../engine/transport.ts';
import { ScreenSidebar, useLockedProjectId, useScreenExtra, useScreenLocation } from '../../shell/context.tsx';
import { AddProject } from './AddProject.tsx';
import { useProjects } from './hooks.ts';
import type { ProjectTab } from './model.ts';
import { ProjectDetail } from './ProjectDetail.tsx';
import { ProjectList } from './ProjectList.tsx';
import './projects.css';

export interface ProjectsScreenProps {
  /** Hộp thoại chọn thư mục; mặc định bridge desktop `window.aidev.dialog.pickFolder` (README phase1 Q7). */
  pickFolder?: () => Promise<string | null>;
}

function defaultPicker(): (() => Promise<string | null>) | undefined {
  const dialog = typeof window === 'undefined' ? undefined : window.aidev?.dialog;
  return dialog ? () => dialog.pickFolder() : undefined;
}

export default function ProjectsScreen({ pickFolder = defaultPicker() }: ProjectsScreenProps = {}) {
  const { t } = useTranslation('f12');
  const projects = useProjects();
  const [projectId, setProjectId] = useScreenLocation();
  const [extra, setExtra] = useScreenExtra('projects');
  const [adding, setAdding] = useState(false);

  // Cửa sổ project (F16 R24): chỉ project của cửa sổ, không thêm project ở đây.
  const locked = useLockedProjectId();
  const items = (projects.data?.items ?? []).filter((i) => locked === null || i.project.id === locked);
  const tab: ProjectTab = extra.tab ?? 'overview';
  const project = items.find((i) => i.project.id === projectId)?.project ?? items[0]?.project ?? null;

  function select(id: string | null, next: ProjectTab = 'overview') {
    setAdding(false);
    setProjectId(id);
    setExtra({ tab: next });
  }

  return (
    <section className="pj-screen" aria-labelledby="projects-title">
      <h1 id="projects-title" className="pj-title">
        {t('f16:screen.projects')}
      </h1>
      <div className="pj-layout">
        <ScreenSidebar>
          <ProjectList items={items} selectedId={adding ? null : (project?.id ?? null)} onSelect={(id, next) => select(id, next)} onAdd={locked === null ? () => setAdding(true) : undefined} />
        </ScreenSidebar>
        <div className="pj-main">
          <RenderGuard area="main" resetKey={`${project?.id ?? ''}:${tab}:${adding}`}>
            {projects.isError ? (
              <p className="pj-error" role="alert">
                {t('projects.loadError', { code: toApiError(projects.error).code })}
              </p>
            ) : adding ? (
              <AddProject pickFolder={pickFolder} onCancel={() => setAdding(false)} onDone={(id) => select(id)} />
            ) : projects.isPending ? (
              <p role="status">{t('common:status.loading')}</p>
            ) : project ? (
              <ProjectDetail project={project} tab={tab} pickFolder={pickFolder} onTabChange={(next) => setExtra({ tab: next })} onRemoved={() => select(null)} />
            ) : (
              <p className="pj-hint">{t('projects.none')}</p>
            )}
          </RenderGuard>
        </div>
      </div>
    </section>
  );
}
