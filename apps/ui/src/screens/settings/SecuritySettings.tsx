// Settings › Bảo mật (F12 R10; T-12-09): mức cô lập đang dùng (`isolation.status`, v1: Mức A) với giải thích
// ngắn: ngăn được gì, không ngăn được gì, quy tắc sử dụng (README §9). Chưa có lựa chọn mức khác ở v1.
// Engine đang dừng tiến trình bằng cách dự phòng (`treeKill`, T-08-21) → cảnh báo kèm cách xử lý.
// Khoá audit (R12b, T-12-13): `AuditKeySection`. "Xuất gói chẩn đoán" (R12): `DiagnosticsSection`.
// Phase 2 (T-12-37): phạm vi đọc cấp app (R15, `ReadScopeSection`); danh sách nhạy cảm built-in (R15) và đường dẫn bảo vệ
// mặc định (R11) chỉ xem, lấy từ `isolation.status` (cùng nguồn với engine). Guard (R17, T-12-38): `GuardSection`.
import type { AppSettings } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { AuditKeySection } from './AuditKeySection.tsx';
import { Columns } from './Columns.tsx';
import { DiagnosticsSection } from './DiagnosticsSection.tsx';
import { GuardSection } from './GuardSection.tsx';
import { ReadScopeSection } from './ReadScopeSection.tsx';

/** Số mục của từng danh sách giải thích (khoá `security.isolation.<danh sách>.<i>`). */
const ITEMS = { prevents: 4, notPrevented: 2, rules: 3 } as const;

function ExplainList({ list }: { list: keyof typeof ITEMS }) {
  const { t } = useTranslation('f12');
  return (
    <>
      <h4>{t(`security.isolation.${list}.title`)}</h4>
      <ul>
        {Array.from({ length: ITEMS[list] }, (_, i) => (
          <li key={i}>{t(`security.isolation.${list}.${i + 1}`)}</li>
        ))}
      </ul>
    </>
  );
}

/** Danh sách chỉ xem: không có điều khiển thêm / bỏ. Engine trả rỗng → nói rõ là chưa có, không coi như "không chặn gì". */
function PatternList({ kind, items }: { kind: 'sensitive' | 'protectedPaths'; items: readonly string[] }) {
  const { t } = useTranslation('f12');
  const id = `st-${kind}-title`;
  return (
    <section className="st-group" aria-labelledby={id}>
      <h3 id={id}>{t(`security.${kind}.title`)}</h3>
      <p className="st-hint">{t(`security.${kind}.hint`)}</p>
      {items.length === 0 ? (
        <p className="st-warn">{t('security.listMissing')}</p>
      ) : (
        <ul className="st-patterns" aria-labelledby={id}>
          {items.map((p) => (
            <li key={p}>
              <code>{p}</code>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Engine không dùng được Job Object (ADR-006): dừng session / thoát app có thể sót tiến trình con. */
function TreeKillWarning() {
  const { t } = useTranslation('f12');
  return (
    <div className="st-warn" role="note" aria-label={t('security.treeKill.title')}>
      <strong>{t('security.treeKill.title')}</strong>
      <p>{t('security.treeKill.body')}</p>
      <p>{t('security.treeKill.fix')}</p>
    </div>
  );
}

function IsolationSection({ level, fallbackKill }: { level: 'A' | 'B' | 'C'; fallbackKill: boolean }) {
  const { t } = useTranslation('f12');
  return (
    <section className="st-group" aria-labelledby="st-iso-title">
      <h3 id="st-iso-title">{t('security.isolation.title')}</h3>
      <p>
        <strong>{t(`security.isolation.level.${level}`)}</strong>
      </p>
      {fallbackKill && <TreeKillWarning />}
      <p className="st-hint">{t('security.isolation.onlyA')}</p>
      {level === 'A' && (
        <>
          <ExplainList list="prevents" />
          <ExplainList list="notPrevented" />
          <ExplainList list="rules" />
        </>
      )}
    </section>
  );
}

export function SecuritySettings({ security }: { security: AppSettings['security'] }) {
  const { t } = useTranslation('f12');
  const engine = useEngine();
  const iso = useQuery({ queryKey: ['isolation.status', {}], queryFn: () => engine.call('isolation.status', {}) });
  if (iso.isPending) return <p role="status">{t('common:status.loading')}</p>;
  return (
    <Columns
      left={
        <>
          <ReadScopeSection value={security.readScope} />
          <GuardSection guards={security.guards} />
        </>
      }
      right={
        <>
          {iso.isError ? (
            <p className="st-error" role="alert">
              {t('settings.loadError', { code: toApiError(iso.error).code })}
            </p>
          ) : (
            <IsolationSection level={iso.data.level} fallbackKill={iso.data.treeKill === 'taskkill'} />
          )}
          {iso.isSuccess && (
            <>
              <PatternList kind="sensitive" items={iso.data.sensitive} />
              <PatternList kind="protectedPaths" items={iso.data.protectedPaths} />
            </>
          )}
          <AuditKeySection />
          <DiagnosticsSection />
        </>
      }
    />
  );
}
