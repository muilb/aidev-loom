// File workflow của project hay của người dùng bị bỏ qua khi nạp (02 §3.9b, Owner chốt 2026-12-22; T-05-02, T-05-28): một dòng cảnh báo, mở ra từng file
// kèm lý do theo mã. Dùng ở nhóm project của màn Workflows và tab Workflows của project (F12 R23). `message` của engine chỉ có
// một ngôn ngữ nên chỉ hiện khi mã chưa nói đủ (`invalid`). Tên file, `message` là chữ của repo: hiện như dữ liệu.
import { WORKFLOW_LIMITS, WORKFLOW_LIST_MAX, type WorkflowSkipped } from '@aidev/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleCode, visibleName } from '../sessions/common/visibleText.ts';

/** File bị bỏ qua đều nằm ở thư mục của nguồn đó (F05 R3, R10) nên danh sách chỉ ghi phần sau. */
const DIRS = { project: '.aidev/workflows/', user: 'workflows/' } as const;
function shortName({ file, source }: WorkflowSkipped): string {
  const dir = DIRS[source ?? 'project'];
  return file.startsWith(dir) && file !== dir ? file.slice(dir.length) : file;
}

function Reason({ s }: { s: WorkflowSkipped }) {
  const { t } = useTranslation('f05');
  switch (s.reason) {
    case 'unsupported_major':
      return t('skipped.unsupported_major', { major: s.major });
    case 'too_large':
      return t('skipped.too_large', { kb: WORKFLOW_LIMITS.maxFileBytes / 1024 });
    case 'yml_extension':
      return t('skipped.yml_extension', { used: visibleName(shortName(s)).replace(/\.yml$/, '.yaml') });
    case 'over_limit':
      return t('skipped.over_limit', { max: WORKFLOW_LIST_MAX });
    case 'duplicate_id':
      return t(s.source === 'user' ? 'skipped.duplicate_id_user' : 'skipped.duplicate_id');
    case 'invalid':
      return t('skipped.invalid');
  }
}

export function SkippedFiles({ files }: { files: readonly WorkflowSkipped[] }) {
  const { t } = useTranslation('f05');
  const id = useId();
  const [open, setOpen] = useState(false);
  if (files.length === 0) return null;
  return (
    <div className="wf-skipped">
      <button type="button" className="wf-skipped-toggle" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
        <span aria-hidden="true">{open ? '▾' : '▸'} ⚠ </span>
        {t('skipped.title', { count: files.length })}
      </button>
      {open && (
        <ul id={id}>
          {files.map((s, i) => (
            <li key={`${i}:${s.file}`}>
              <code className="wf-skipped-file">
                <bdi>{visibleName(shortName(s))}</bdi>
              </code>{' '}
              <span>
                <Reason s={s} />
              </span>
              {s.reason === 'invalid' && s.message !== '' && (
                <span className="wf-skipped-detail">
                  <bdi>{visibleCode(s.message)}</bdi>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
