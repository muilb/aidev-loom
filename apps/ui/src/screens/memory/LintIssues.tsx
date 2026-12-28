// Mục sai định dạng và lỗi khác của kho (F15 R18, R21; AC-15-04 phần UI; T-15-17): `memory.lint` ở commit cấu hình. Mục sai
// không vào index nên không có trong danh sách (`memory.list`); khung này nêu file, mục, trường và lỗi. Chỉ hiện lỗi
// (`severity: error`); cảnh báo (mồ côi, `paths` không khớp…) chỉ đếm, xem đủ ở `aidev-cli memory lint` hay tab Chất lượng
// (Phase sau). Lỗi thu thành một dòng có số lỗi và nút "Xem chi tiết" (T-15-29). Thông báo lỗi do engine viết; vẫn hiện qua `text.ts` như chữ của kho.
import type { MemoryLintIssue } from '@aidev/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { shownName, shownText } from './text.ts';
import type { useMemoryLint } from './useMemory.ts';

type LintQuery = ReturnType<typeof useMemoryLint>;

function Issue({ i }: { i: MemoryLintIssue }) {
  const { t } = useTranslation('f15');
  return (
    <li className="mm-issue">
      <span className="mm-item-title">
        {i.file !== null ? <code><bdi>{shownName(i.file)}</bdi></code> : <span>{t('lint.noFile')}</span>}
        <span className="mm-badge">{t(`lint.code.${i.code}`)}</span>
      </span>
      {(i.unitId !== null || i.field !== null) && (
        <span className="mm-item-meta">
          {i.unitId !== null && (
            <>
              {t('lint.unit')} <code><bdi>{shownName(i.unitId)}</bdi></code>
            </>
          )}
          {i.unitId !== null && i.field !== null && ' · '}
          {i.field !== null && (
            <>
              {t('lint.field')} <code><bdi>{shownName(i.field)}</bdi></code>
            </>
          )}
        </span>
      )}
      <span className="mm-item-desc">
        <bdi>{shownText(i.message)}</bdi>
      </span>
    </li>
  );
}

export function LintIssues({ q }: { q: LintQuery }) {
  const { t } = useTranslation('f15');
  const id = useId();
  const [open, setOpen] = useState(false);
  if (q.isError) {
    return (
      <p className="mm-error" role="alert">
        {t('lint.loadFailed', { code: toApiError(q.error).code })}{' '}
        <button type="button" className="sh-btn" onClick={() => void q.refetch()}>
          {t('list.retry')}
        </button>
      </p>
    );
  }
  if (q.data === undefined) return null;
  if (q.data.treeHash === null) return <p className="mm-hint">{t('lint.noStore')}</p>;
  const errors = q.data.issues.filter((i) => i.severity === 'error');
  const warnings = q.data.issues.length - errors.length;
  const rest = (
    <>
      {warnings > 0 && <p className="mm-hint">{t('lint.warnings', { count: warnings })}</p>}
      {q.data.truncated && <p className="mm-hint">{t('lint.truncated')}</p>}
    </>
  );
  if (errors.length === 0) {
    return (
      <div>
        <p className="mm-hint">{t('lint.none', { units: q.data.units })}</p>
        {rest}
      </div>
    );
  }
  return (
    <section className="mm-lint" aria-labelledby={`${id}-title`}>
      <div className="mm-lint-line">
        <h2 id={`${id}-title`}>{t('lint.title', { count: errors.length })}</h2>
        <button type="button" className="sh-btn" aria-expanded={open} aria-controls={`${id}-more`} onClick={() => setOpen(!open)}>
          {t('lint.details')}
        </button>
      </div>
      <div id={`${id}-more`} className="mm-lint-more" hidden={!open}>
        <p className="mm-hint">{t('lint.explain')}</p>
        <ul className="mm-list">
          {errors.map((i, n) => (
            <Issue key={n} i={i} />
          ))}
        </ul>
        {rest}
      </div>
    </section>
  );
}
