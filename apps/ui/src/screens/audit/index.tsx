// Màn Audit (F13 R5, §5; T-13-15): thanh lọc + danh sách event theo trang. Project của màn qua `useScreenProject`
// (F16 AC-16-03, T-16-19): đổi ở đây không đổi project đang chọn. Xác minh / xuất (T-13-16), báo cáo usage (T-13-17),
// bấm event mở session (T-13-18) làm ở task sau.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NoProjectGate } from '../../shell/screen-project/NoProjectGate.tsx';
import { useScreenProject } from '../../shell/screen-project/useScreenProject.ts';
import { AuditFilters } from './AuditFilters.tsx';
import { AuditList } from './AuditList.tsx';
import { EMPTY_DRAFT, toAuditFilter, type AuditDraft } from './filter.ts';
import { useAuditList } from './useAuditList.ts';
import '../sessions/common/controls.css';
import './audit.css';

function AuditBody() {
  const { projectId } = useScreenProject();
  const [draft, setDraft] = useState<AuditDraft>(EMPTY_DRAFT);
  const res = toAuditFilter(draft, projectId);
  const q = useAuditList(res.ok ? res.filter : null);
  return (
    <>
      <AuditFilters draft={draft} onChange={setDraft} rangeInvalid={!res.ok} />
      {res.ok && <AuditList q={q} onSession={(s) => setDraft({ ...draft, session: { id: s.id, seq: s.seq, title: s.title } })} />}
    </>
  );
}

export default function AuditScreen() {
  const { t } = useTranslation('f16');
  return (
    <section className="au" aria-labelledby="au-title">
      <h1 id="au-title">{t('screen.audit')}</h1>
      <NoProjectGate>
        <AuditBody />
      </NoProjectGate>
    </section>
  );
}
