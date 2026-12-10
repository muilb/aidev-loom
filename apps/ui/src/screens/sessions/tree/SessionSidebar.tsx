// Sidebar màn Sessions (F01 R1, R7, R10, R11): tiêu đề "Sessions" + nút lọc + nút `+`, ô tìm (engine lọc), cây.
// Khung (C1) đặt component này vào vùng sidebar và truyền hành động điều hướng.
import { TreeFilterSchema, type Id, type SessionNode, type TreeFilter } from '@aidev/contracts';
import { ToggleGroup } from 'radix-ui';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { tKey } from '../../../i18n/keys.ts';
import '../common/controls.css';
import { SessionTreeView } from './SessionTreeView.tsx';
import { useCollapsedProjects } from './useCollapsedProjects.ts';
import { useSessionTree } from './useSessionTree.ts';
import { useTreeCommands } from './useTreeCommands.ts';

const FILTER_LABEL: Record<TreeFilter, string> = {
  all: tKey('f01:filter.all'),
  needs_me: tKey('f01:filter.needsMe'),
  running: tKey('f01:filter.running'),
  failed: tKey('f01:filter.failed'),
  archived: tKey('f01:filter.archived'),
};

/** Id ô tìm — khung đặt focus vào đây khi bấm `Ctrl+F` (F16 R13 `sidebar.find`). */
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
  onOpenInNewWindow?: (node: SessionNode) => void;
}

export function SessionSidebar(props: SessionSidebarProps) {
  const { t } = useTranslation('f01');
  const [filter, setFilter] = useState<TreeFilter>('all');
  const [query, setQuery] = useState('');
  const data = useSessionTree(filter, query);
  const { collapsed, toggle } = useCollapsedProjects();
  const commands = useTreeCommands();
  const headingId = useId();

  return (
    <section className="ss" aria-labelledby={headingId}>
      <div className="ss-head">
        <h2 id={headingId} className="ss-title">
          {t('sidebar.title')}
        </h2>
        <button type="button" className="sh-icon-btn" aria-label={t('sidebar.new')} title={t('sidebar.new')} onClick={() => props.onNewSession(null)}>
          <span aria-hidden="true">+</span>
        </button>
      </div>
      <ToggleGroup.Root
        type="single"
        className="ss-filters"
        aria-label={t('filter.label')}
        value={filter}
        onValueChange={(v) => v && setFilter(v as TreeFilter)}
      >
        {TreeFilterSchema.options.map((f) => (
          <ToggleGroup.Item key={f} value={f} className="ss-filter">
            {t(FILTER_LABEL[f])}
          </ToggleGroup.Item>
        ))}
      </ToggleGroup.Root>
      <input
        id={SESSION_SEARCH_ID}
        type="search"
        className="st-input ss-search"
        aria-label={t('search.label')}
        placeholder={t('search.placeholder')}
        value={query}
        maxLength={200}
        onChange={(e) => setQuery(e.target.value)}
      />
      {data.error && (
        <p className="st-error" role="alert">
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
            onToggleProject={toggle}
            onLoadMore={data.loadMore}
            onNewSession={(projectId) => props.onNewSession(projectId)}
          />
        ) : (
          !data.error && <p role="status">{t('common:status.loading')}</p>
        )}
      </div>
    </section>
  );
}
