// Nút Xuất YAML và kết quả (F05 AC-05-07; T-05-30). Mỗi lý do lỗi một câu nói cách làm tiếp; tên file, thư mục là dữ liệu.
import { WORKFLOW_CHANGED } from '@aidev/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../../engine/transport.ts';
import { visibleName } from '../../sessions/common/visibleText.ts';
import { fileLines } from '../editor/useSaveWorkflow.ts';
import type { ExportState } from './useExportWorkflow.ts';

export function ExportButton({ state }: { state: ExportState }) {
  const { t } = useTranslation('f05');
  return (
    <button type="button" className="sh-btn" aria-disabled={state.pending} onClick={state.start}>
      {t(state.editing ? 'export.actionSaved' : 'export.action')}
    </button>
  );
}

const Name = ({ name }: { name: string }) => (
  <code>
    <bdi>{visibleName(name)}</bdi>
  </code>
);

function Files({ names }: { names: readonly string[] }) {
  return (
    <ul className="wf-error-files">
      {names.map((name) => (
        <li key={name}>
          <Name name={name} />
        </li>
      ))}
    </ul>
  );
}

function ExportError({ error }: { error: unknown }) {
  const { t } = useTranslation('f05');
  const { code, reason, details } = toApiError(error);
  if (reason === 'export_file_exists') {
    return (
      <>
        <p>{t('export.exists')}</p>
        <Files names={fileLines(details?.['file'])} />
      </>
    );
  }
  if (reason === 'prompts_mismatch') {
    return (
      <>
        <p>{t('export.missing')}</p>
        <Files names={fileLines(details?.['missing'])} />
      </>
    );
  }
  if (reason === WORKFLOW_CHANGED) return <p>{t('export.changed')}</p>;
  if (code === 'unsupported') return <p>{t('export.badFolder')}</p>;
  if (code === 'not_found') return <p>{t('export.gone')}</p>;
  if (code === 'validation_failed') return <p>{t('export.invalid')}</p>;
  return <p>{t('export.failed', { code })}</p>;
}

function FolderForm({ state }: { state: ExportState }) {
  const { t } = useTranslation('f05');
  const id = useId();
  const [dir, setDir] = useState('');
  return (
    <form
      className="wf-export-form"
      onSubmit={(e) => {
        e.preventDefault();
        state.submit(dir);
      }}
    >
      <label htmlFor={id}>{t('export.folder')}</label>
      <input id={id} type="text" className="sh-input" autoFocus value={dir} onChange={(e) => setDir(e.target.value)} />
      <button type="submit" className="sh-btn">
        {t('export.submit')}
      </button>
    </form>
  );
}

/** Vùng kết quả luôn có mặt để trình đọc màn hình đọc được chữ mới. */
export function ExportStatus({ state }: { state: ExportState }) {
  const { t } = useTranslation('f05');
  const { done, error, pending, typing } = state;
  return (
    <>
      {typing && <FolderForm state={state} />}
      <div className="wf-export" role="status">
        {pending ? (
          <p>{t('export.running')}</p>
        ) : error !== null ? (
          <div className="wf-error">
            <ExportError error={error} />
          </div>
        ) : (
          done && (
            <>
              <p>
                ✓ {t('export.done', { count: done.files.length })} <Name name={done.dir} />
              </p>
              <Files names={done.files} />
              {done.editing && <p>{t('export.savedOnly')}</p>}
            </>
          )
        )}
      </div>
    </>
  );
}
