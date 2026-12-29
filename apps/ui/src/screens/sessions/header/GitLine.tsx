// Git của header (F03 R1a, R1c, F10 §5, AC-03-14): `GitBranch` ở dòng hai, bấm để chép đúng chuỗi; `BaseAhead` là dòng ba;
// `GitLine` trong "Chi tiết" có branch đầy đủ, base `origin/<base> @ <sha>`, "base có
// thể cũ", "Base đã tiến N commit" + file xung đột (engine gửi ≤ 5, còn lại đếm), link PR (chỉ `https://`, mở bằng trình
// duyệt mặc định qua bridge), nút Mở thư mục (T-01-12). Chỉ hiện khi `SessionDetail.git` có giá trị (session có worktree).
// `prUrl` null (compare / PR có URL không phải `https://`, branch đã đẩy mà remote không phải GitHub, hoặc chỉ có branch
// local) → text từ event `pr_created` / `pushed` (`PrText.tsx`, T-03-29).
import { ApiFailure, apiError, type ApiError, type SessionDetail, type SessionGitView } from '@aidev/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError, type AidevBridge } from '../../../engine/transport.ts';
import { intlLocale, isLanguage } from '../../../i18n/i18n.ts';
import { PrText } from './PrText.tsx';

/** Lỗi của bridge có câu riêng; lý do khác hiện theo mã. */
const SHELL_REASONS = new Set(['no_shell', 'no_worktree', 'worktree_missing', 'worktree_invalid', 'url_not_allowed', 'open_failed']);

function shellBridge(): Pick<AidevBridge, 'shell'>['shell'] | undefined {
  return (globalThis as { aidev?: Partial<Pick<AidevBridge, 'shell'>> }).aidev?.shell;
}

async function viaShell(fn: (shell: Pick<AidevBridge, 'shell'>['shell']) => ReturnType<AidevBridge['shell']['openExternal']>): Promise<void> {
  const shell = shellBridge();
  if (!shell) throw new ApiFailure(apiError('unsupported', 'Không có bridge desktop', { reason: 'no_shell' }));
  // Bridge trả lỗi dạng dữ liệu, không ném (transport.ts).
  const res = await fn(shell);
  if (!res.ok) throw new ApiFailure(res.error);
}

export function GitBranch({ branch }: { branch: string }) {
  const { t } = useTranslation('f03');
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null);
  const copy = async () => {
    try {
      const clipboard = globalThis.navigator?.clipboard;
      if (!clipboard) throw new Error('no clipboard');
      await clipboard.writeText(branch);
      setCopied('ok');
    } catch {
      setCopied('failed');
    }
  };
  return (
    <>
      <button type="button" className="sh-git-branch" title={`${branch}\n${t('header.git.copyBranch')}`} aria-label={t('header.git.copyBranchLabel', { branch })} onClick={() => void copy()}>
        <code>{branch}</code>
      </button>
      <span role="status" className="sh-meta">
        {copied && t(`header.git.${copied === 'ok' ? 'copied' : 'copyFailed'}`)}
      </span>
    </>
  );
}

export function GitLine({ session, git }: { session: SessionDetail; git: SessionGitView }) {
  const { t, i18n } = useTranslation('f03');
  const [error, setError] = useState<ApiError | null>(null);
  const locale = intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi');
  const run = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(toApiError(err));
    }
  };
  return (
    <div className="sh-line sh-git">
      <code className="sh-git-full">{git.branch}</code>
      <span className="sh-meta" title={git.baseSha}>
        {t('header.git.base', { ref: git.baseRef, sha: git.baseSha.slice(0, 7) })}
      </span>
      {git.stale && (
        <span className="sh-git-warn">
          {git.fetchedAt === null
            ? t('header.git.stale')
            : t('header.git.staleAt', { at: new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(git.fetchedAt) })}
        </span>
      )}
      {git.prUrl !== null ? (
        <a
          className="sh-git-pr"
          href={git.prUrl}
          onClick={(e) => {
            e.preventDefault();
            const url = git.prUrl;
            if (url !== null) void run(() => viaShell((s) => s.openExternal(url)));
          }}
        >
          {t('header.git.openPr')}
        </a>
      ) : (
        <PrText sessionId={session.id} />
      )}
      {shellBridge() && (
        <button type="button" className="sh-btn" onClick={() => void run(() => viaShell((s) => s.openSessionFolder(session.id)))}>
          {t('header.git.openFolder')}
        </button>
      )}
      {error && (
        <span className="sh-error" role="alert">
          {error.reason && SHELL_REASONS.has(error.reason) ? t(`header.git.error.${error.reason}`) : t('header.actionFailed', { code: error.code })}
        </span>
      )}
    </div>
  );
}

/** F10 R5b: base đã tiến + file xung đột (≤ 5 tên, còn lại "và K file khác"). Engine chỉ gửi sau bước `git.pr` (R1c). */
export function BaseAhead({ status }: { status: NonNullable<SessionGitView['baseStatus']> }) {
  const { t } = useTranslation('f03');
  return (
    <div className="sh-line sh-git-warn">
      <span>
        {t('header.git.ahead', { count: status.aheadBy })}
        {status.conflicts.length > 0 && (
          <>
            {t('header.git.conflicts')}{' '}
            {status.conflicts.map((f, i) => (
              <span key={f}>
                {i > 0 && ', '}
                <bdi>
                  <code>{f}</code>
                </bdi>
              </span>
            ))}
            {status.moreConflicts > 0 && ` ${t('header.git.moreConflicts', { count: status.moreConflicts })}`}
          </>
        )}
      </span>
    </div>
  );
}
