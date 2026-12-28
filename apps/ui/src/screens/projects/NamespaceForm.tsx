// Namespace `<user>` của branch `aidev/<user>/…` (F12 R3c, F10 R1; AC-12-32): slug ≤ 20 ký tự. Sai → lỗi tại trường kèm
// gợi ý slug, không gọi engine. Để trống = tự xác định; engine chưa trả namespace tự xác định được là gì nên nói rõ cách tính.
import { BRANCH_LIMITS, NamespaceSchema, isWindowsReservedName, suggestNamespace, type Project } from '@aidev/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { useDraft } from '../../shell/drafts.ts';
import { useProjectCommand } from './hooks.ts';

export function NamespaceForm({ project }: { project: Project }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const update = useProjectCommand('project.update');
  const draft = useDraft(`projects/${project.id}/overview/namespace`, project.settings.namespace ?? '');
  const text = draft.value;
  const [tried, setTried] = useState(false);
  const value = text.trim();
  const valid = value === '' || NamespaceSchema.safeParse(value).success;
  const suggestion = valid ? null : suggestNamespace(value);
  const serverError = update.isError ? toApiError(update.error) : null;
  const rejected = serverError?.fieldErrors?.['settings.namespace'] !== undefined;
  const showError = (tried && !valid) || rejected;

  function edit(next: string) {
    draft.set(next);
    update.reset();
  }

  return (
    <form
      className="pj-edit"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (valid) update.mutateAsync({ projectId: project.id, settings: { namespace: value === '' ? null : value } }).then(() => draft.saved(text), () => undefined);
      }}
    >
      <label htmlFor={`${id}-ns`}>{t('projects.namespace.label')}</label>
      <input
        id={`${id}-ns`}
        type="text"
        value={text}
        maxLength={200}
        spellCheck={false}
        aria-invalid={showError || undefined}
        aria-describedby={`${id}-hint${showError ? ` ${id}-err` : ''}`}
        onChange={(e) => edit(e.target.value)}
      />
      <button type="submit" disabled={update.isPending}>
        {t('projects.namespace.save')}
      </button>
      {suggestion !== null && (
        <button type="button" onClick={() => edit(suggestion)}>
          {t('projects.namespace.use', { slug: suggestion })}
        </button>
      )}
      <span className="pj-hint" role="status">
        {update.isSuccess ? t('projects.savedForNew') : ''}
      </span>
      {showError && (
        <p id={`${id}-err`} className="pj-error pj-line" role="alert">
          {isWindowsReservedName(value) ? t('projects.namespace.reserved') : t('projects.namespace.invalid', { max: BRANCH_LIMITS.user })}
        </p>
      )}
      {serverError && !rejected && (
        <p className="pj-error pj-line" role="alert">
          {t('projects.saveError', { code: serverError.code })}
        </p>
      )}
      <p id={`${id}-hint`} className="pj-hint pj-line">
        {value !== '' && valid ? t('projects.namespace.preview', { prefix: `aidev/${value}/` }) : t('projects.namespace.auto')}
      </p>
    </form>
  );
}
