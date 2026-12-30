// Câu lỗi của lần lưu (F05 R8; T-05-28), một câu cho mỗi mã của `workflow.save`. Tên file và câu của engine là dữ liệu.
import { WORKFLOW_CHANGED } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../../engine/transport.ts';
import { visibleCode, visibleName } from '../../sessions/common/visibleText.ts';
import { existingPrompt, fileLines } from './useSaveWorkflow.ts';

function Files({ names }: { names: readonly string[] }) {
  return (
    <ul className="wf-error-files">
      {names.map((name) => (
        <li key={name}>
          <code>
            <bdi>{visibleName(name)}</bdi>
          </code>
        </li>
      ))}
    </ul>
  );
}

export function SaveError({ error }: { error: unknown }) {
  const { t } = useTranslation('f05');
  const { code, reason, message, details, fieldErrors } = toApiError(error);
  const [missing, extra] = [fileLines(details?.['missing']), fileLines(details?.['extra'])];
  const [file] = fileLines(details?.['file']);
  const prompt = existingPrompt(error);
  switch (reason) {
    case 'workflow_invalid':
      if (fieldErrors?.['id'] === 'reserved_id') return <p>{t('save.reservedId')}</p>;
      return (
        <>
          <p>{t('save.invalid')}</p>
          <p className="wf-error-detail">
            <bdi>{visibleCode(message)}</bdi>
          </p>
        </>
      );
    case 'prompts_mismatch':
      return (
        <>
          {missing.length > 0 && <p>{t('save.missing')}</p>}
          <Files names={missing} />
          {extra.length > 0 && <p>{t('save.extra')}</p>}
          <Files names={extra} />
        </>
      );
    case 'workflow_exists':
      if (prompt !== null) {
        return (
          <p>
            <bdi>{t('save.existsPrompt', { file: visibleName(prompt) })}</bdi>
          </p>
        );
      }
      return (
        <>
          <p>{t('save.existsWorkflow')}</p>
          {file !== undefined && <Files names={[file]} />}
        </>
      );
    case WORKFLOW_CHANGED:
      return <p>{t('save.changed')}</p>;
    default:
      return <p>{t('save.failed', { code })}</p>;
  }
}
