// Màn Audit (F13 R5, §5; T-13-15): thanh lọc + danh sách event theo trang. Project của màn qua `useScreenProject`
// (F16 AC-16-03, T-16-19): đổi ở đây không đổi project đang chọn. Hàng nút `au-actions` (§5) mở báo cáo usage thay cho danh
// sách (T-13-17); xác minh / xuất (T-13-16) đặt nút cùng hàng, bấm event mở session (T-13-18) làm ở task sau.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NoProjectGate } from '../../shell/screen-project/NoProjectGate.tsx';
import { useScreenProject } from '../../shell/screen-project/useScreenProject.ts';
import { AuditFilters } from './AuditFilters.tsx';
import { AuditList } from './AuditList.tsx';
import { UsageReport } from './UsageReport.tsx';
import { EMPTY_DRAFT, toAuditFilter, type AuditDraft } from './filter.ts';
import type { UsageDraft } from './usage-model.ts';
import { useAuditList } from './useAuditList.ts';
import '../sessions/common/controls.css';
import './audit.css';

function AuditBody() {
  const { t } = useTranslation('f13');
  const { projectId } = useScreenProject();
  const [draft, setDraft] = useState<AuditDraft>(EMPTY_DRAFT);
  const [showUsage, setShowUsage] = useState(false);
  const [usageDraft, setUsageDraft] = useState<UsageDraft | null>(null);
  const res = toAuditFilter(draft, projectId);
  const q = useAuditList(res.ok ? res.filter : null);
  return (
    <>
      {!showUsage && <AuditFilters draft={draft} onChange={setDraft} rangeInvalid={!res.ok} />}
      {/* Cùng một nút ở hai chế độ: bấm xong focus không mất (NFR-09). */}
      <div className="au-actions">
        <button type="button" className="sh-btn" onClick={() => setShowUsage(!showUsage)}>
          {t(showUsage ? 'usage.back' : 'usage.open')}
        </button>
      </div>
      {showUsage && <UsageReport draft={usageDraft} onChange={setUsageDraft} />}
      {!showUsage && res.ok && <AuditList q={q} onSession={(s) => setDraft({ ...draft, session: { id: s.id, seq: s.seq, title: s.title } })} />}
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
