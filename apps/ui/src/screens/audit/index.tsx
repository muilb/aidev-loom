// Màn Audit (F13 R5, §5; T-13-15): hai mục (T-13-26) và bộ lọc (T-13-25) ở sidebar + danh sách event theo trang. Project của màn qua `useScreenProject`
// (F16 AC-16-03, T-16-19): đổi ở đây không đổi project đang chọn. Hàng nút `au-actions` (§5): xác minh chuỗi, xuất JSONL
// (T-13-16), báo cáo usage thay cho danh sách (T-13-17). Bấm event → mở session tại event đó (`useOpenEvent`, T-13-18).
import { useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RenderGuard } from '../../components/RenderGuard.tsx';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { reread } from '../../engine/reread.ts';
import { NoProjectGate } from '../../shell/screen-project/NoProjectGate.tsx';
import { useShell } from '../../shell/context.tsx';
import { useScreenProject } from '../../shell/screen-project/useScreenProject.ts';
import { useScreenReturn } from '../../shell/useScreenReturn.ts';
import { AuditFilters } from './AuditFilters.tsx';
import { AuditList } from './AuditList.tsx';
import { AuditNav, type AuditView } from './AuditNav.tsx';
import { ExportPanel } from './ExportPanel.tsx';
import { FilterButton, FilterSidebar, useFilterSidebar } from './FilterSidebar.tsx';
import { RANGE_ERROR, UsageControls, useUsageOptions, type UsageOptions } from './UsageControls.tsx';
import { UsageReport } from './UsageReport.tsx';
import { VerifyStatus } from './VerifyStatus.tsx';
import { isBusy, useAuditJob } from './audit-jobs.ts';
import { EMPTY_DRAFT, countFilters, toAuditFilter, type AuditDraft } from './filter.ts';
import { useAuditList } from './useAuditList.ts';
import { useOpenEvent } from './useOpenEvent.ts';
import './audit.css';

/** Quay lại màn thì đọc lại mục đang hiện (`usage` null = danh sách event); mục kia tự đọc lại lúc mở. */
function useRereadOnReturn(usage: UsageOptions | null): void {
  const qc = useQueryClient();
  useScreenReturn(() => {
    usage?.opened();
    void reread(qc, [usage ? 'usage.report' : 'audit.list']);
  });
}

function AuditBody() {
  const { t } = useTranslation('f13');
  const engine = useEngine();
  const { projectId } = useScreenProject();
  const [draft, setDraft] = useState<AuditDraft>(EMPTY_DRAFT);
  const [view, setView] = useState<AuditView>('events');
  const showUsage = view === 'usage';
  const usage = useUsageOptions();
  const verify = useAuditJob('verify');
  const exporting = useAuditJob('export');
  // Màn dựng lại khi đang xuất hoặc đã xuất xong → mở sẵn khung để thấy tiến độ, đường dẫn file.
  const [showExport, setShowExport] = useState(exporting.view.phase !== 'idle');
  const verifyButton = useRef<HTMLButtonElement>(null);
  const viewButton = useRef<HTMLButtonElement>(null);
  const exportId = useId();
  const res = toAuditFilter(draft, projectId);
  const shownRes = showUsage ? usage.res : res;
  const rangeError = shownRes.ok ? null : shownRes.error;
  const q = useAuditList(res.ok ? res.filter : null, !showUsage);
  useRereadOnReturn(showUsage ? usage : null);
  const openEvent = useOpenEvent();
  const side = useFilterSidebar();
  const { layout, toggleSidebar } = useShell();
  const show = (next: AuditView) => {
    if (next === 'usage' && !showUsage) usage.opened();
    setView(next);
  };
  const select = (next: AuditView) => {
    show(next);
    if (layout === 'wide') return;
    // Lớp phủ che nội dung vừa chọn: đóng nó, focus về nút cùng việc ở đầu màn (NFR-09).
    viewButton.current?.focus();
    toggleSidebar(true);
  };
  return (
    <>
      <FilterSidebar api={side}>
        <AuditNav view={view} onSelect={select} />
        {showUsage ? <UsageControls options={usage} /> : <AuditFilters draft={draft} onChange={setDraft} rangeInvalid={!res.ok} />}
      </FilterSidebar>
      <RenderGuard area="main" resetKey={view}>
        <div className="au-actions">
          <FilterButton api={side} label={showUsage ? t('usage.options') : undefined} count={showUsage ? 0 : countFilters(draft)} />
          {!showUsage && (
            <>
              <button
                ref={verifyButton}
                type="button"
                className="sh-btn"
                aria-disabled={isBusy(verify.view)}
                onClick={() => void verify.job.start(() => engine.call('audit.verify', {}))}
              >
                {t('verify.action')}
              </button>
              <button type="button" className="sh-btn" aria-expanded={showExport} aria-controls={showExport ? exportId : undefined} onClick={() => setShowExport(!showExport)}>
                {t('export.action')}
              </button>
            </>
          )}
          {/* Hai mục ở sidebar đang khuất thì đổi bằng nút này. Một nút ở hai chế độ: bấm xong focus không mất (NFR-09). */}
          {side.needsButton && (
            <button ref={viewButton} type="button" className="sh-btn" onClick={() => show(showUsage ? 'events' : 'usage')}>
              {t(showUsage ? 'usage.back' : 'usage.open')}
            </button>
          )}
        </div>
        {/* Lỗi khoảng ngày nằm cạnh ô nhập; sidebar ẩn thì báo ở đây, nếu không màn trống mà không rõ lý do. */}
        {!side.shown && rangeError && (
          <p role="alert" className="au-error">
            {t(RANGE_ERROR[rangeError])}
          </p>
        )}
        {!showUsage && verify.view.phase !== 'idle' && <VerifyStatus {...verify} back={verifyButton} />}
        {!showUsage && showExport && <ExportPanel id={exportId} filter={res.ok ? res.filter : null} {...exporting} />}
        {showUsage && <UsageReport options={usage} />}
        {!showUsage && res.ok && <AuditList q={q} onOpen={openEvent} onSession={(s) => setDraft({ ...draft, session: { id: s.id, seq: s.seq, title: s.title } })} />}
      </RenderGuard>
    </>
  );
}

export default function AuditScreen() {
  const { t } = useTranslation('f13');
  return (
    <section className="au" aria-labelledby="au-title">
      <h1 id="au-title">{t('f16:screen.audit')}</h1>
      <NoProjectGate>
        <AuditBody />
      </NoProjectGate>
    </section>
  );
}
