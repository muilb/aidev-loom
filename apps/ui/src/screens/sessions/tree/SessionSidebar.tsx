// Sidebar màn Sessions (F01 R1, R7, R10, R11): tiêu đề "Sessions" + nút lọc + nút "Session mới", ô tìm (engine lọc), cây.
// Màn Sessions (index.tsx) đặt component này vào sidebar của khung (`<ScreenSidebar>`) và truyền hành động điều hướng.
import type { Id, ProjectHealth, SessionNode, TreeFilter } from '@aidev/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconButton } from '../../../components/IconButton.tsx';
import { useNewSessionDialog } from '../../../dialogs/new-session/index.ts';
import { SessionFilter } from './SessionFilter.tsx';
import { SessionTreeView } from './SessionTreeView.tsx';
import { useCollapsedProjects, useLocalCollapsed } from './useCollapsedProjects.ts';
import { useSessionTree } from './useSessionTree.ts';
import { useTreeCommands } from './useTreeCommands.ts';

/** Id ô tìm; khung tìm ô này qua thuộc tính `data-sidebar-search` khi bấm `Ctrl+F` (F16 R13 `sidebar.find`). */
export const SESSION_SEARCH_ID = 'session-search';

export interface SessionSidebarProps {
  selectedSessionId: Id | null;
  chatsSelected?: boolean;
  onOpenSession(node: SessionNode, projectId: Id | null): void;
  onOpenChats(): void;
  onSelectProject(projectId: Id): void;
  /** Hộp thoại Session mới (F02) với project đang chọn / project của thư mục. */
  onNewSession(projectId: Id | null): void;
  onAddProject(): void;
  onOpenProjectSettings(projectId: Id): void;
  /** Bấm ⚠ của thư mục project (AC-01-10). */
  onOpenProjectHealth(projectId: Id, health: ProjectHealth): void;
  onOpenInNewWindow?: (node: SessionNode) => void;
  /** Menu thư mục project: mở project trong cửa sổ mới (F16 R23). */
  onOpenProjectWindow?: ((projectId: Id) => void) | undefined;
  /** Cửa sổ project (F16 R24): cây chỉ có project này, không có "+ Thêm project". */
  onlyProject?: Id | undefined;
  /** Bộ lọc do màn điều khiển (lệnh khung `sessions.showRunning` / `showFailed`); vắng = sidebar tự giữ. */
  filter?: TreeFilter;
  onFilterChange?: (f: TreeFilter) => void;
  /** Đổi giá trị → đọc lại cây (vd. vừa thêm project, F01 AC-01-14: chưa có event `sessions` cho project mới). */
  reloadKey?: number;
}

export function SessionSidebar(props: SessionSidebarProps) {
  const { t } = useTranslation('f01');
  const [ownFilter, setOwnFilter] = useState<TreeFilter>('all');
  const filter = props.filter ?? ownFilter;
  const setFilter = props.onFilterChange ?? setOwnFilter;
  const [query, setQuery] = useState('');
  const data = useSessionTree(filter, query, props.onlyProject);
  const { reload } = data;
  const { reloadKey } = props;
  useEffect(() => {
    if (reloadKey) reload();
  }, [reloadKey, reload]);
  const shared = useCollapsedProjects();
  const local = useLocalCollapsed();
  const { collapsed, toggle } = props.onlyProject ? local : shared;
  const commands = useTreeCommands();
  // "Chạy lại" ở menu cây (F01 R8, Q6): mở hộp thoại Session mới điền sẵn (một hộp thoại cho cả cửa sổ, F02 T-02-11).
  const { open: openNewSession } = useNewSessionDialog();

  return (
    // Dòng tiêu đề "Sessions" do khung vẽ (F16 R2); ở đây chỉ còn nhãn vùng + nút "Session mới" (F01 R1).
    <section className="ss" aria-label={t('sidebar.title')}>
      <div className="ss-head">
        <IconButton icon="plus" label={t('sidebar.new')} text={t('sidebar.new')} onClick={() => props.onNewSession(null)} />
      </div>
      <SessionFilter value={filter} onChange={setFilter} />
      <input
        id={SESSION_SEARCH_ID}
        data-sidebar-search
        type="search"
        className="st-input ss-search"
        aria-label={t('search.label')}
        placeholder={t('search.placeholder')}
        value={query}
        maxLength={200}
        onChange={(e) => setQuery(e.target.value)}
      />
      {data.error && (
        <p className="st-list-error" role="alert">
          {t('loadFailed', { code: data.error.code })}
        </p>
      )}
      <div className="ss-tree">
        {data.tree ? (
          <SessionTreeView
            {...props}
            tree={data.tree}
            collapsed={collapsed}
            commands={commands}
            canAddProject={props.onlyProject === undefined}
            onToggleProject={toggle}
            onLoadMore={data.loadMore}
            onNewSession={(projectId) => props.onNewSession(projectId)}
            onRerun={openNewSession}
          />
        ) : (
          !data.error && <p role="status">{t('common:status.loading')}</p>
        )}
      </div>
    </section>
  );
}
