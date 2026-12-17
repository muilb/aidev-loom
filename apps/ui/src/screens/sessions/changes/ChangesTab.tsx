// Tab Thay đổi của màn session (F03 R5, T-03-18): file của diff `base..HEAD` (+/−, nhị phân, đổi tên), đánh dấu
// đường dẫn bảo vệ / runner config (policy trong snapshot, 02 §8); bung một file mới tải hunk của file đó.
// Danh sách đến từ `useSessionDiff` ở `SessionView` (dùng chung để đếm số file trên tab).
import type { DiffFileView, Id } from '@aidev/contracts';
import type { UseQueryResult } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../../engine/transport.ts';
import { FILE_STATUS_SYMBOL, hunkLineKind } from './model.ts';
import { useFileHunks, type DiffList } from './useSessionDiff.ts';
import './changes.css';

function Hunks({ sessionId, file }: { sessionId: Id; file: string }) {
  const { t } = useTranslation('f03');
  const q = useFileHunks(sessionId, file);
  if (q.error) return <p className="cg-error" role="alert">{t('changes.fileFailed', { code: toApiError(q.error).code })}</p>;
  if (!q.data) return <p role="status">{t('common:status.loading')}</p>;
  if (q.data.binary) return <p className="cg-note">{t('changes.binaryBody')}</p>;
  if (q.data.hunks === '') return <p className="cg-note">{t('changes.noContent')}</p>;
  const lines = q.data.hunks.replace(/\n$/, '').split('\n');
  return (
    <>
      {q.data.truncated && <p className="cg-note">{t('changes.truncated')}</p>}
      <pre className="cg-hunks">
        {lines.map((line, i) => (
          <span key={i} className={`cg-line cg-${hunkLineKind(line)}`}>
            {line}
            {'\n'}
          </span>
        ))}
      </pre>
    </>
  );
}

function FileRow({ sessionId, f }: { sessionId: Id; f: DiffFileView }) {
  const { t } = useTranslation('f03');
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <li className={`cg-file cg-${f.status}`}>
      <button type="button" className="cg-row" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((v) => !v)}>
        <span className="cg-symbol" aria-hidden>
          {FILE_STATUS_SYMBOL[f.status]}
        </span>
        <span className="visually-hidden">{t(`changes.status.${f.status}`)}: </span>
        <span className="cg-path">{f.oldPath === undefined ? f.path : `${f.oldPath} → ${f.path}`}</span>
        {f.binary ? (
          <span className="cg-tag">{t('changes.binary')}</span>
        ) : (
          <span className="cg-count">
            <span className="cg-add">+{f.added}</span> <span className="cg-del">−{f.deleted}</span>
          </span>
        )}
        {f.protected && <span className="cg-tag cg-warn">{t('changes.protected')}</span>}
        {f.runnerConfig && <span className="cg-tag cg-warn">{t('changes.runnerConfig')}</span>}
      </button>
      {open && (
        <div id={bodyId} className="cg-body">
          <Hunks sessionId={sessionId} file={f.path} />
        </div>
      )}
    </li>
  );
}

export function ChangesTab({ sessionId, diff }: { sessionId: Id; diff: UseQueryResult<DiffList> }) {
  const { t } = useTranslation('f03');
  if (diff.error) return <p className="cg-error" role="alert">{t('changes.loadFailed', { code: toApiError(diff.error).code })}</p>;
  if (!diff.data) return <p role="status">{t('common:status.loading')}</p>;
  if (diff.data.files.length === 0) return <p className="cg-note">{t('changes.empty')}</p>;
  return (
    <div className="cg">
      <ul className="cg-list" aria-label={t('changes.listLabel')}>
        {diff.data.files.map((f) => (
          <FileRow key={f.path} sessionId={sessionId} f={f} />
        ))}
      </ul>
      {diff.data.moreFiles > 0 && <p className="cg-note">{t('changes.moreFiles', { count: diff.data.moreFiles })}</p>}
    </div>
  );
}
