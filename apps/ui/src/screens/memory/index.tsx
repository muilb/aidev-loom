// Màn Memory tối thiểu Phase 2 (F15 R55 phần Phase 2, R18; AC-15-04, AC-15-20 phần UI; T-15-17). Project của màn qua
// `useScreenProject` (F16 AC-16-03, T-16-19): đổi ở đây không đổi project đang chọn. Sidebar: ô đổi project, bộ lọc, danh
// sách mục; khung chính: lỗi kho (mục sai định dạng, `memory.lint`) và chi tiết mục đang mở. Chỉ đọc: đề xuất, "Thử truy
// xuất", tab Chất lượng & chi phí (R56–R58) làm ở task sau.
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
import { useMemoryLint, useMemoryList } from './useMemory.ts';
import './memory.css';

/** Chờ ngừng gõ ở ô tag / đường dẫn trước khi hỏi engine (lọc đường dẫn có thể phải so glob trên cả repo). */
export const FILTER_DEBOUNCE_MS = 300;

/** Nội dung theo một project; đổi project thì dựng lại (bộ lọc, mục đang mở về trống). */
function ProjectMemory({ projectId }: { projectId: string }) {
  const { t } = useTranslation('f15');
  const [draft, setDraft] = useState<MemoryDraft>(EMPTY_DRAFT);
  const [openId, setOpenId] = useState<string | null>(null);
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
          <MemoryFilters draft={draft} onChange={setDraft} tooLong={shownRes.ok ? null : shownRes.tooLong} />
          {res.ok && <MemoryList q={list} selectedId={openId} onSelect={(item) => setOpenId(item.id)} />}
        </div>
      </ScreenSidebar>
      <div className="mm-main">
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
