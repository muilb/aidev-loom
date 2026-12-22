// Dòng git của header (F03 R1c, F10 §5, AC-03-14): branch bấm để chép đúng chuỗi, base `origin/<base> @ <sha>`, "base có
// thể cũ", "Base đã tiến N commit" + file xung đột (engine gửi ≤ 5, còn lại đếm), link PR (chỉ `https://`, mở bằng trình
// duyệt mặc định qua bridge), nút Mở thư mục (T-01-12). Chỉ hiện khi `SessionDetail.git` có giá trị (session có worktree).
// Đã push mà `prUrl` null (compare / PR có URL không phải `https://`, hoặc chỉ có branch local) → text từ event `pr_created`.
import { ApiFailure, apiError, PrCreatedPayloadSchema, type ApiError, type SessionDetail, type SessionGitView } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError, type AidevBridge } from '../../../engine/transport.ts';
import { intlLocale, isLanguage } from '../../../i18n/i18n.ts';

/** Lỗi của bridge có câu riêng; lý do khác hiện theo mã. */
const SHELL_REASONS = new Set(['no_shell', 'no_worktree', 'worktree_missing', 'worktree_invalid', 'url_not_allowed', 'open_failed']);
/** Số event mới nhất đọc để tìm `pr_created` (bước `git.pr` là một trong các bước cuối). */
const PR_EVENT_SCAN = 200;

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

export interface GitLineProps {
  session: SessionDetail;
  git: SessionGitView;
  /** Chép vào clipboard; test tiêm bản giả. */
  clipboard?: { writeText(text: string): Promise<void> } | undefined;
}

export function GitLine({ session, git, clipboard = globalThis.navigator?.clipboard }: GitLineProps) {
  const { t, i18n } = useTranslation('f03');
  const [error, setError] = useState<ApiError | null>(null);
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null);
  const locale = intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi');
  const run = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(toApiError(err));
    }
  };
  const copy = async () => {
    try {
      if (!clipboard) throw new Error('no clipboard');
      await clipboard.writeText(git.branch);
      setCopied('ok');
    } catch {
      setCopied('failed');
    }
  };
  return (
    <div className="sh-line sh-git">
      <button type="button" className="sh-git-branch" title={t('header.git.copyBranch')} aria-label={t('header.git.copyBranchLabel', { branch: git.branch })} onClick={() => void copy()}>
        <code>{git.branch}</code>
      </button>
      <span role="status" className="sh-meta">
        {copied && t(`header.git.${copied === 'ok' ? 'copied' : 'copyFailed'}`)}
      </span>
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
      {git.baseStatus && <BaseAhead status={git.baseStatus} />}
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
        git.pushedSha !== null && <PrText sessionId={session.id} pushedSha={git.pushedSha} />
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

/** F10 R5b: base đã tiến + file xung đột (≤ 5 tên, còn lại "và K file khác"). */
function BaseAhead({ status }: { status: NonNullable<SessionGitView['baseStatus']> }) {
  const { t } = useTranslation('f03');
  return (
    <span className="sh-git-warn">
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
  );
}

/** Đã push nhưng không có link `https://`: đọc `pr_created` mới nhất; URL khác scheme chỉ hiện dạng chữ, không mở. */
function PrText({ sessionId, pushedSha }: { sessionId: string; pushedSha: string }) {
  const { t } = useTranslation('f03');
  const engine = useEngine();
  const q = useQuery({
    queryKey: ['session.events', sessionId, 'pr_created', pushedSha],
    queryFn: async () => {
      const page = await engine.call('session.events', { sessionId, order: 'desc', limit: PR_EVENT_SCAN });
      const ev = page.items.find((e) => e.type === 'pr_created');
      const p = ev ? PrCreatedPayloadSchema.safeParse(ev.payload) : null;
      return p?.success ? p.data : null;
    },
  });
  if (!q.data) return null;
  const p = q.data;
  return (
    <span className="sh-meta">
      {p.kind === 'local' ? t('header.git.local', { sha: pushedSha.slice(0, 7) }) : t(`header.git.${p.kind}Text`, { url: p.url ?? '' })}
    </span>
  );
}
