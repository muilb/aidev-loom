// Màn Memory tối thiểu Phase 2 (F15 R55 phần Phase 2, R18; AC-15-04, AC-15-20 phần UI; T-15-17). Project của màn qua
// `useScreenProject` (F16 AC-16-03, T-16-19): đổi ở đây không đổi project đang chọn. Sidebar: ô đổi project, bộ lọc, danh
// sách mục; khung chính: lỗi kho (mục sai định dạng, `memory.lint`) và chi tiết mục đang mở. Tab "Ghi nhớ tạm" (R56): T-15-39,
// `notes/`. "Thử truy xuất", tab Chất lượng & chi phí (R57, R58) làm ở task sau.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RenderGuard } from '../../components/RenderGuard.tsx';
import { useDebounced } from '../../components/useDebounced.ts';
import { ScreenSidebar } from '../../shell/context.tsx';
import { NoProjectGate } from '../../shell/screen-project/NoProjectGate.tsx';
import { ScreenProjectSwitcher } from '../../shell/screen-project/ScreenProjectSwitcher.tsx';
import { useScreenProject } from '../../shell/screen-project/useScreenProject.ts';
import { EMPTY_DRAFT, toMemoryFilter, type MemoryDraft } from './filter.ts';
import { LintIssues } from './LintIssues.tsx';
import { MemoryDetail } from './MemoryDetail.tsx';
import { MemoryFilters } from './MemoryFilters.tsx';
import { MemoryList } from './MemoryList.tsx';
import { NotesTab } from './notes/NotesTab.tsx';
import { useMemoryLint, useMemoryList } from './useMemory.ts';
import './memory.css';

/** Chờ ngừng gõ ở ô tag / đường dẫn trước khi hỏi engine (lọc đường dẫn có thể phải so glob trên cả repo). */
export const FILTER_DEBOUNCE_MS = 300;

const TABS = ['entries', 'notes'] as const;
type Tab = (typeof TABS)[number];

function TabNav({ tab, onTab }: { tab: Tab; onTab(next: Tab): void }) {
  const { t } = useTranslation('f15');
  return (
    // Không dùng <nav>: thanh icon của khung là vùng điều hướng duy nhất, như màn Audit.
    <section aria-label={t('notes.tab.label')}>
      <ul className="sh-nav">
        {TABS.map((id) => <li key={id}><button type="button" className="sh-nav-item" aria-current={tab === id ? 'page' : undefined} onClick={() => onTab(id)}>{t(`notes.tab.${id}`)}</button></li>)}
      </ul>
    </section>
  );
}

/** Nội dung theo một project; đổi project thì dựng lại (bộ lọc, mục đang mở về trống). */
function ProjectMemory({ projectId }: { projectId: string }) {
  const { t } = useTranslation('f15');
  const [draft, setDraft] = useState<MemoryDraft>(EMPTY_DRAFT);
  const [openId, setOpenId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('entries');
  // Tab Ghi nhớ tạm mở rồi thì giữ sống: qua lại không mất phần đang chọn.
  const [visited, setVisited] = useState(false);
  const settled = useDebounced(draft, FILTER_DEBOUNCE_MS);
  // Ô chọn lọc ngay; chỉ ô chữ chờ ngừng gõ.
  const res = toMemoryFilter({ ...draft, tag: settled.tag, path: settled.path });
  const shownRes = toMemoryFilter(draft);
  const list = useMemoryList(projectId, res.ok ? res.filter : null);
  const lint = useMemoryLint(projectId);
  return (
    <>
      <ScreenSidebar>
        <div className="mm-sidebar">
          <ScreenProjectSwitcher />
          <TabNav tab={tab} onTab={(next) => (setTab(next), next === 'notes' && setVisited(true))} />
          {tab === 'entries' && <MemoryFilters draft={draft} onChange={setDraft} tooLong={shownRes.ok ? null : shownRes.tooLong} />}
          {tab === 'entries' && res.ok && <MemoryList q={list} selectedId={openId} onSelect={(item) => setOpenId(item.id)} />}
        </div>
      </ScreenSidebar>
      {visited && <div className="mm-notes" hidden={tab !== 'notes'}><RenderGuard area="main" resetKey={tab}><NotesTab projectId={projectId} /></RenderGuard></div>}
      <div className="mm-main" hidden={tab !== 'entries'}>
        <RenderGuard area="main" resetKey={openId}>
          <LintIssues q={lint} />
          {openId !== null ? <MemoryDetail key={openId} projectId={projectId} id={openId} onOpen={setOpenId} /> : <p className="mm-hint">{t('main.pick')}</p>}
        </RenderGuard>
      </div>
    </>
  );
}

function MemoryBody() {
  const { t } = useTranslation('f15');
  const { projectId } = useScreenProject();
  if (projectId === null) {
    return (
      <>
        <ScreenSidebar>
          <div className="mm-sidebar">
            <ScreenProjectSwitcher />
          </div>
        </ScreenSidebar>
        <p className="mm-hint">{t('main.noProject')}</p>
      </>
    );
  }
  return <ProjectMemory key={projectId} projectId={projectId} />;
}

export default function MemoryScreen() {
  const { t } = useTranslation('f15');
  return (
    <section className="mm" aria-labelledby="mm-title">
      <h1 id="mm-title">{t('f16:screen.memory')}</h1>
      <NoProjectGate>
        <MemoryBody />
      </NoProjectGate>
    </section>
  );
}
