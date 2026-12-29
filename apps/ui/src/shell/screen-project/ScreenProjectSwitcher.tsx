// Ô đổi project của màn (F16 R5; T-16-19): dùng trong màn Workflows, Memory, Audit. Mục đầu = theo project đang chọn.
// Cửa sổ project (R24) không có ô này.
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useLockedProjectId, useShell } from '../context.tsx';
import { useProjectList, useScreenProject } from './useScreenProject.ts';

export function ScreenProjectSwitcher() {
  const { t } = useTranslation('f16');
  const id = useId();
  const projects = useProjectList() ?? [];
  const { selectedProjectId } = useShell();
  const { projectId, setProjectId, followsSelected } = useScreenProject();
  const locked = useLockedProjectId();
  if (locked !== null) return null;
  const selected = projects.find((p) => p.id === selectedProjectId);
  return (
    <div className="screen-project">
      <label htmlFor={id}>{t('screenProject.label')}</label>
      <select id={id} className="sh-input" value={followsSelected ? '' : (projectId ?? '')} onChange={(e) => setProjectId(e.target.value || null)}>
        <option value="">{selected ? t('screenProject.follow', { name: selected.name }) : t('screenProject.followNone')}</option>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </div>
  );
}
