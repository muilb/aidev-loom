// Hộp Nhập kit (F05 R14, AC-05-25 đến AC-05-28; T-05-53): thư mục → bảng kiểm → kết quả. Nhập không phải là tin cậy (INV-21): bảng kết quả
// chỉ dẫn tới từng workflow để xem, không có nút tin cậy cả kit.
import { WORKFLOW_KIT_LIMITS, type WorkflowKitImportOutput } from '@aidev/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogField } from '../../../components/DialogField.tsx';
import { DialogFrame } from '../../../components/DialogFrame.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { visibleName } from '../../sessions/common/visibleText.ts';
import { KitTable } from './KitTable.tsx';
import { useKitImport, type KitImport } from './useKitImport.ts';

const Name = ({ name }: { name: string }) => (
  <code>
    <bdi>{visibleName(name)}</bdi>
  </code>
);

function Result({ out, onOpen }: { out: WorkflowKitImportOutput; onOpen(id: string): void }) {
  const { t } = useTranslation('f05');
  return (
    <>
      <p>
        {out.imported.length > 0 && '✓ '}
        {t('kit.imported', { count: out.imported.length })}
      </p>
      {out.imported.length > 0 && (
        <>
          <p className="sh-warn-line">⚠ {t('kit.reviewEach')}</p>
          <ul className="wf-kit-notes">
            {out.imported.map(({ id }) => (
              <li key={id}>
                <Name name={id} />{' '}
                <button type="button" className="sh-btn" aria-label={t('kit.openOne', { id })} onClick={() => onOpen(id)}>
                  {t('kit.open')}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {out.skipped.length > 0 && (
        <>
          <p>{t('kit.skipped', { count: out.skipped.length })}</p>
          <ul className="wf-kit-notes">
            {out.skipped.map(({ path, reason }) => (
              <li key={path} className="sh-warn-line">
                <Name name={path} />: {t(`kit.skip.${reason}`)}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function Failed({ kit }: { kit: KitImport }) {
  const { t } = useTranslation('f05');
  const { code, reason } = toApiError(kit.error);
  return (
    <p className="sh-error-line" role="alert">
      {reason === 'kit_changed' ? t('kit.changed') : reason === 'kit_unreadable' ? t('kit.unreadable') : t('kit.failed', { code })}{' '}
      <button type="button" className="sh-btn" onClick={kit.recheck}>
        {t('kit.recheck')}
      </button>
    </p>
  );
}

function Checked({ kit }: { kit: KitImport }) {
  const { t } = useTranslation('f05');
  const { rows } = kit;
  return (
    <>
      <div role="status">
        {kit.importing ? <p>{t('kit.importing')}</p> : rows === null ? kit.error === null && <p>{t('kit.checking')}</p> : <p>{rows.length === 0 ? t('kit.none') : t('kit.found', { count: rows.length })}</p>}
        {kit.left > 0 && <p className="sh-warn-line">⚠ {t('kit.left', { count: kit.left })}</p>}
        {kit.over > 0 && <p className="sh-warn-line">⚠ {t('kit.over', { count: kit.over, max: WORKFLOW_KIT_LIMITS.workflows })}</p>}
      </div>
      {kit.error !== null && <Failed kit={kit} />}
      {rows !== null && rows.length > 0 && <KitTable rows={rows} kit={kit} />}
    </>
  );
}

export interface KitDialogProps {
  /** null = máy không có hộp chọn thư mục: gõ đường dẫn. */
  dir: string | null;
  onDir(dir: string): void;
  projectId: string | null;
  taken: ReadonlySet<string>;
  onOpen(id: string): void;
}

export function KitDialog({ dir, onDir, projectId, taken, onOpen }: KitDialogProps) {
  const { t } = useTranslation('f05');
  const [typed, setTyped] = useState('');
  const kit = useKitImport(dir, projectId, taken);
  const { done } = kit;
  const submit = dir === null ? t('kit.check') : done ? undefined : t('kit.submit', { count: kit.chosen });
  return (
    <DialogFrame
      wide
      title={t('kit.title')}
      description={dir === null ? t('kit.about') : <Name name={dir} />}
      cancel={t('kit.close')}
      submit={submit}
      blocked={dir === null ? typed.trim() === '' : !kit.ready}
      locked={kit.importing}
      onSubmit={() => (dir === null ? onDir(typed.trim()) : kit.submit())}
    >
      {dir === null ? (
        <DialogField label={t('kit.folder')}>{(c) => <input {...c} type="text" value={typed} onChange={(e) => setTyped(e.target.value)} />}</DialogField>
      ) : done ? (
        <div role="status">
          <Result out={done} onOpen={onOpen} />
        </div>
      ) : (
        <Checked kit={kit} />
      )}
    </DialogFrame>
  );
}
