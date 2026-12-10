// Màn Projects (F12 §4.1, §5; T-12-06): danh sách + badge (R22), thêm project (R1, R2), chi tiết theo tab (R23).
// Mở từ chỗ khác (R24: ⚠ / ⚙ trên thư mục project trong cây, thanh trạng thái) bằng prop `projectId` + `tab`;
// khi không truyền, mở project / tab lần trước (`settings.ui.projects`).
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { useSettings, useUpdateSettings } from '../settings/hooks.ts';
import { AddProject } from './AddProject.tsx';
import { useProjects } from './hooks.ts';
import type { ProjectTab } from './model.ts';
import { ProjectDetail } from './ProjectDetail.tsx';
import { ProjectList } from './ProjectList.tsx';
import './projects.css';

export interface ProjectsScreenProps {
  projectId?: string;
  tab?: ProjectTab;
  /** Hộp thoại chọn thư mục; mặc định bridge desktop `window.aidev.dialog.pickFolder` (README phase1 Q7). */
  pickFolder?: () => Promise<string | null>;
}

function defaultPicker(): (() => Promise<string | null>) | undefined {
  const dialog = typeof window === 'undefined' ? undefined : window.aidev?.dialog;
  return dialog ? () => dialog.pickFolder() : undefined;
}

export default function ProjectsScreen({ projectId: openId, tab: openTab, pickFolder = defaultPicker() }: ProjectsScreenProps = {}) {
  const { t } = useTranslation('f12');
  const projects = useProjects();
  const settings = useSettings();
  const update = useUpdateSettings();
  const [sel, setSel] = useState<{ projectId: string | null; tab: ProjectTab } | null>(openId ? { projectId: openId, tab: openTab ?? 'overview' } : null);
  const [adding, setAdding] = useState(false);

  const items = projects.data?.items ?? [];
  const saved = settings.data?.ui.projects;
  const current = sel ?? (saved ? { projectId: saved.projectId, tab: saved.tab } : { projectId: null, tab: 'overview' as ProjectTab });
  const project = items.find((i) => i.project.id === current.projectId)?.project ?? items[0]?.project ?? null;

  function select(projectId: string | null, tab: ProjectTab = 'overview') {
    setSel({ projectId, tab });
    setAdding(false);
    // Nhớ project / tab cho lần mở sau (F16 §6 `ui.projects`); lỗi lưu không chặn điều hướng.
    update.mutate({ ui: { projects: { projectId, tab } } });
  }

  return (
    <section className="pj-screen" aria-labelledby="projects-title">
      <h1 id="projects-title" className="pj-title">
        {t('f16:screen.projects')}
      </h1>
      <div className="pj-layout">
        <ProjectList items={items} selectedId={adding ? null : (project?.id ?? null)} onSelect={(id, tab) => select(id, tab)} onAdd={() => setAdding(true)} />
        <div className="pj-main">
          {projects.isError ? (
            <p className="pj-error" role="alert">
              {t('projects.loadError', { code: toApiError(projects.error).code })}
            </p>
          ) : adding ? (
            <AddProject pickFolder={pickFolder} onCancel={() => setAdding(false)} onDone={(id) => select(id)} />
          ) : projects.isPending ? (
            <p role="status">{t('common:status.loading')}</p>
          ) : project ? (
            <ProjectDetail project={project} tab={current.tab} onTabChange={(tab) => select(project.id, tab)} onRemoved={() => select(null)} />
          ) : (
            <p className="pj-hint">{t('projects.none')}</p>
          )}
        </div>
      </div>
    </section>
  );
}
