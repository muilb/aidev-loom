// Sidebar của màn Bảng việc (F17 §5): project, sprint, "Việc của tôi". Cửa sổ project không có ô đổi project (F16 R24).
import type { Sprint } from '@aidev/contracts';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ScreenSidebar } from '../../shell/context.tsx';
import { ScreenProjectSwitcher } from '../../shell/screen-project/ScreenProjectSwitcher.tsx';
import { sortSprints, type BoardFilter } from './model.ts';
import { visibleName } from '../sessions/common/visibleText.ts';

export interface BoardSidebarProps {
  /** Vắng khi chưa có bảng: chỉ còn ô đổi project. */
  board?: { sprints: readonly Sprint[]; filter: BoardFilter; onChange(filter: BoardFilter): void; sprintButton: ReactNode };
}

export function BoardSidebar({ board }: BoardSidebarProps) {
  return (
    <ScreenSidebar>
      <div className="bd-sidebar">
        <ScreenProjectSwitcher />
        {board && <Filters {...board} />}
      </div>
    </ScreenSidebar>
  );
}

function Filters({ sprints, filter, onChange, sprintButton }: NonNullable<BoardSidebarProps['board']>) {
  const { t } = useTranslation('f17');
  const item = (id: string | null, name: string, open = false) => (
    <li key={id ?? ''}>
      <button type="button" className="sh-nav-item" aria-current={id === filter.sprintId ? 'true' : undefined} onClick={() => onChange({ ...filter, sprintId: id })}>
        <bdi>{name}</bdi>
        {open && <span className="sh-badge">{t('sidebar.open')}</span>}
      </button>
    </li>
  );
  return (
    <>
      <section aria-label={t('sidebar.sprints')}>
        <div className="sh-hint">{t('sidebar.sprints')}</div>
        <ul className="sh-nav">
          {sortSprints(sprints).map((s) => item(s.id, visibleName(s.name), s.state === 'open'))}
          {item(null, t('sidebar.allSprints'))}
        </ul>
        {sprintButton}
      </section>
      <label>
        <input type="checkbox" checked={filter.mine} onChange={(e) => onChange({ ...filter, mine: e.target.checked })} />{' '}
        {t('sidebar.mine')}
      </label>
    </>
  );
}
