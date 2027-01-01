// Khung dưới dải bước khi bước agent dừng vì cấu hình git (F10 R2b, T-10-17): nguyên nhân, từng khoá đổi, đã khôi phục hay
// chưa, và nút chạy tiếp (`session.resume`, engine chụp lại cấu hình). Session lúc này đã `failed`: `session.cancel` trả
// `conflict` (02 §2.2) nên không có nút Huỷ; để nguyên hoặc Chạy lại ở header.
// Engine đã che secret và đường dẫn worktree. Chữ do agent đặt (khoá, file, giá trị) hiện ký tự vô hình thành dạng thấy được.
import { isSecretGitConfigKey, type GitConfigChange, type GitConfigChangeKind, type SessionDetail, type SessionGitConfigFailure } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { tKey } from '../../../i18n/keys.ts';
import { visibleCommand, visibleName } from '../common/visibleText.ts';
import { ResumeButton } from '../header/RunButtons.tsx';
import { sessionKey } from '../header/useSessionDetail.ts';
import './git-config.css';

const KIND: Record<GitConfigChangeKind, string> = {
  added: tKey('f03:gitConfig.kind.added'),
  changed: tKey('f03:gitConfig.kind.changed'),
  removed: tKey('f03:gitConfig.kind.removed'),
  file: tKey('f03:gitConfig.kind.file'),
  commondir: tKey('f03:gitConfig.kind.commondir'),
};

function Values({ change: c }: { change: GitConfigChange }) {
  const { t } = useTranslation('f03');
  if (c.kind !== 'added' && c.kind !== 'changed') return null;
  if (c.values === undefined) return <p className="gc-muted">{t(isSecretGitConfigKey(c.key) ? 'gitConfig.valueSecret' : 'gitConfig.valueMissing')}</p>;
  return (
    <div>
      <span className="gc-muted">{t('gitConfig.newValue')}</span>
      {c.values.map((v, i) => (
        <pre key={i} className="gc-value" dir="ltr">
          {visibleCommand(v)}
        </pre>
      ))}
    </div>
  );
}

function Change({ change: c }: { change: GitConfigChange }) {
  const { t } = useTranslation('f03');
  return (
    <li>
      <p>
        <span className="gc-tag">{t(KIND[c.kind])}</span>{' '}
        {c.key !== '' && c.kind !== 'commondir' && (
          <>
            <code>
              <bdi>{visibleName(c.key)}</bdi>
            </code>{' '}
          </>
        )}
        <span className={c.restored ? 'gc-muted' : 'gc-warn'}>{t(c.restored ? 'gitConfig.restored' : 'gitConfig.notRestored')}</span>
      </p>
      <p className="gc-muted">
        {t(c.scope === 'repo' ? 'gitConfig.scopeRepo' : 'gitConfig.scopeGlobal')}: <bdi>{visibleName(c.file)}</bdi>
      </p>
      <Values change={c} />
    </li>
  );
}

function Details({ data }: { data: SessionGitConfigFailure }) {
  const { t } = useTranslation('f03');
  const { gitConfig, gitConfigError } = data.failure;
  if (gitConfig === undefined) {
    return (
      <>
        <p>{t('gitConfig.unchecked')}</p>
        <pre className="gc-value">{visibleCommand(gitConfigError.message)}</pre>
      </>
    );
  }
  // Danh sách bị cắt thì không biết phần không hiện đã đặt lại hết chưa.
  const all = gitConfig.changes.every((c) => c.restored);
  const state = !all ? 'gitConfig.someLeft' : gitConfig.truncated === true ? 'gitConfig.shownRestored' : 'gitConfig.allRestored';
  return (
    <>
      <p>
        {t('gitConfig.changed')} {t(state)}
      </p>
      <ul className="gc-list">
        {gitConfig.changes.map((c, i) => (
          <Change key={i} change={c} />
        ))}
      </ul>
      {gitConfig.droppedOrigin && (
        <p>
          {t('gitConfig.droppedOrigin', { urls: gitConfig.droppedOrigin.map(visibleCommand).join(', ') })} {t('gitConfig.droppedOriginHint')}
        </p>
      )}
      {gitConfig.truncated === true && <p>{t('gitConfig.truncated', { count: gitConfig.changes.length })}</p>}
      {data.valuesTruncated && <p>{t('gitConfig.valuesTruncated')}</p>}
    </>
  );
}

/** Lý do của lần dừng này; `endedAt` đổi mỗi lần session dừng nên lần dừng sau tải lại, không hiện kết quả cũ. */
function useFailure(session: SessionDetail) {
  const engine = useEngine();
  return useQuery({
    queryKey: ['session.gitConfigFailure', session.id, session.endedAt],
    queryFn: () => engine.call('session.gitConfigFailure', { sessionId: session.id }),
  });
}

function Panel({ session }: { session: SessionDetail }) {
  const { t } = useTranslation('f03');
  const qc = useQueryClient();
  const title = useId();
  const q = useFailure(session);
  // Event có thể tới trước kết quả của command: giữ bản mới hơn (như header).
  const onChanged = useCallback(
    (s: SessionDetail) => qc.setQueryData<SessionDetail>(sessionKey(s.id), (cur) => (cur && cur.updatedAt > s.updatedAt ? cur : s)),
    [qc],
  );
  if (q.error) {
    const { code } = toApiError(q.error);
    return code === 'unsupported' ? null : (
      <p className="gc-error" role="alert">
        {t('gitConfig.loadFailed', { code })}{' '}
        <button type="button" className="sh-btn" onClick={() => void q.refetch()}>
          {t('needYou.retry')}
        </button>
      </p>
    );
  }
  if (!q.data) return null;
  return (
    <section className="gc" aria-labelledby={title}>
      <h3 id={title}>{t('gitConfig.title', { step: q.data.stepId })}</h3>
      <Details data={q.data} />
      {session.resumable && (
        <div className="gc-actions">
          <ResumeButton session={session} onChanged={onChanged} label={t('gitConfig.resume')} />
          <span className="gc-muted">{t('gitConfig.resumeHint')}</span>
        </div>
      )}
    </section>
  );
}

/** Chỉ hỏi engine khi session dừng vì workspace; lỗi workspace loại khác (tạo worktree…) → engine trả null, không có khung. */
export function GitConfigFailure({ session }: { session: SessionDetail }) {
  return session.state === 'failed' && session.stateReason === 'workspace_error' ? <Panel session={session} /> : null;
}
