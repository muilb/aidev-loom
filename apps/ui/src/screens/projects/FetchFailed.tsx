// "Fetch lại" lỗi ở tab Tổng quan (F12 R23; T-10-71): vì sao, sửa thế nào, và nguyên văn dòng git báo. App không tự chạy lệnh đăng nhập.
import { FETCH_FAILURES, type FetchFailure } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { CopyText } from '../../components/CopyText.tsx';
import type { toApiError } from '../../engine/transport.ts';
import { visibleName } from '../sessions/common/visibleText.ts';

const COMMAND = 'git fetch origin';
/** Loại lỗi mà chạy lệnh ở terminal thì sửa được, hoặc thấy rõ hơn. */
const RUN_IT: ReadonlySet<FetchFailure> = new Set(['login', 'timeout', 'other']);

export function FetchFailed({ error, branch }: { error: ReturnType<typeof toApiError>; branch: string }) {
  const { t } = useTranslation('f12');
  const why = FETCH_FAILURES.find((f) => f === error.details?.['why']) ?? 'other';
  const text = String(error.details?.['text'] ?? '');
  return (
    <div className="pj-error">
      <p role="alert">{t(`projects.overview.fetchFailed.${why}`, { branch })}</p>
      {RUN_IT.has(why) && (
        <p>
          <code>{COMMAND}</code> <CopyText text={COMMAND} />
        </p>
      )}
      {text !== '' && <p className="pj-hint">{t('projects.overview.gitSaid', { text: visibleName(text) })}</p>}
    </div>
  );
}
