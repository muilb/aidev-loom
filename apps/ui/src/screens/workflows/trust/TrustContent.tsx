// Nội dung màn tin cậy workflow (F12 R2d; plan F05 §11.4 S3, §11.9): cấu hình chung và tham số (`WorkflowSettings`), các bước
// (profile, prompt viết trong bước, logic bước, thời gian chờ, lặp), toàn văn từng `prompt_file` và file lệnh mà prompt gọi, commit, tác giả gần nhất, lưu ý `pr_without_approval`. Chữ của repo
// không rút gọn; ký tự ẩn / đảo chiều hiện thành `⟨U+XXXX⟩` (`HiddenText`).
import { previewOnFail, StepChangesSchema, StepSummarySchema, stepRoleUses, type WorkflowStep, type WorkflowTrustCommand, type WorkflowTrustInfo, type WorkflowTrustPrompt, type WorkflowTrustRole } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { NoticeLine } from '../../../dialogs/new-session/PreviewPanel.tsx';
import { OnFail } from '../StepsPreview.tsx';
import { Body, HiddenText } from '../../../components/HiddenText.tsx';
import { Rest, WorkflowSettings } from './WorkflowSettings.tsx';

type Reviewed = WorkflowTrustInfo['file'];
/** Hướng dẫn của vai trò dài hơn mức này thì nhắc, vì nó vào mọi lượt của bước. */
const ROLE_TEXT_WARN_BYTES = 8 * 1024;

/** Trạng thái tin cậy và commit gần nhất đổi file (null = file của người dùng); engine không đọc được `git log` thì tác giả rỗng. */
function Review({ r }: { r: Pick<Reviewed, 'trust' | 'lastCommit'> }) {
  const { t } = useTranslation('f12');
  return (
    <p className="wt-meta">
      <span className="wt-badge" data-trust={r.trust}>
        {t(`workflowTrust.fileTrust.${r.trust}`)}
      </span>{' '}
      {r.lastCommit === null ? null : r.lastCommit.author === '' ? (
        <span className="wt-warn">{t('projects.review.lastCommitUnknown')}</span>
      ) : (
        <>
          {t('projects.review.lastCommit')} <code title={r.lastCommit.sha}>{r.lastCommit.sha.slice(0, 12)}</code> · <HiddenText text={r.lastCommit.author} />
        </>
      )}
    </p>
  );
}

/** Một `prompt_file`, một file lệnh hay file hướng dẫn của một vai trò (`steps` = các bước dùng vai trò đó): chỉ bản hiện đủ mới có mã, bản bị cắt / không đọc được kèm lý do. */
function FileItem({ head, f, steps }: { head: string; f: WorkflowTrustPrompt | WorkflowTrustCommand | WorkflowTrustRole; steps?: string }) {
  const { t } = useTranslation('f12');
  // File hướng dẫn không đọc được vẫn hiện đường dẫn khai trong `roles.yaml`, để biết phải sửa file nào.
  const path = f.status === 'complete' ? f.path : 'instructions' in f ? `.aidev/${f.instructions}` : null;
  return (
    <li className="wt-file">
      <h5>
        <HiddenText text={head} /> {path !== null && <code className="wt-path"><HiddenText text={path} /></code>}
      </h5>
      {steps !== undefined && <p className="wt-hint">{t('workflowTrust.roleSteps')} <HiddenText text={steps} /></p>}
      {f.status === 'complete' && <Review r={f} />}
      {f.status === 'complete' && 'sanitized' in f && f.sanitized && <p className="wt-hint">{t('workflowTrust.sanitized')}</p>}
      {f.status === 'complete' && 'instructions' in f && f.bytes > ROLE_TEXT_WARN_BYTES && <p className="wt-warn">{t('workflowTrust.roleLong')}</p>}
      {f.status === 'unreadable' && <p className="wt-warn">{t(`workflowTrust.problem.${f.problem}`)}</p>}
      {f.status === 'truncated' && <p className="wt-warn">{t('workflowTrust.truncated')}</p>}
      {f.status !== 'unreadable' && <Body text={f.text} />}
    </li>
  );
}

function StepItem({ s }: { s: WorkflowStep }) {
  const { t } = useTranslation('f12');
  const { id, uses, when, on_fail: onFail, fail_when: failWhen, timeout, loop, with: config = {}, ...extra } = s;
  const { role, profile, prompt, prompt_file: promptFile, changes, summary, ...rest } = (uses === 'agent' ? config : {}) as Record<string, unknown>;
  const told = StepChangesSchema.safeParse(changes);
  const summed = StepSummarySchema.safeParse(summary);
  // Giá trị mà bản app này chưa có câu thì vẫn hiện nguyên dạng.
  const other = uses === 'agent' ? { ...(changes === undefined || told.success ? {} : { changes }), ...(summary === undefined || summed.success ? {} : { summary }), ...rest } : config;
  return (
    <li className="wt-step">
      <p className="wt-step-head">
        <strong><HiddenText text={id} /></strong> (<HiddenText text={uses} />) <OnFail onFail={previewOnFail(onFail)} />
      </p>
      {typeof onFail === 'object' && <p className="wt-hint">{t(`workflowTrust.feedback.${onFail.feedback}`)}</p>}
      {failWhen !== undefined && (
        <p className="wt-hint">
          {t('workflowTrust.failWhen')} <code><HiddenText text={failWhen} /></code>
        </p>
      )}
      {timeout !== undefined && <p className="wt-hint">{t('workflowTrust.timeout', { count: timeout })}</p>}
      {loop !== undefined && <p className="wt-hint">{t(`workflowTrust.loop.${loop}`)}</p>}
      {when !== undefined && (
        <p className="wt-hint">
          {t('f05:step.when')} <code><HiddenText text={when} /></code>
        </p>
      )}
      {typeof role === 'string' && <p>{t('workflowTrust.agent', { role, profile })}</p>}
      {told.success && <p className="wt-hint">{t(`workflowTrust.changes.${told.data}`)}</p>}
      {summed.success && <p className="wt-hint">{t(`workflowTrust.summary.${summed.data}`)}</p>}
      {typeof prompt === 'string' && <Body text={prompt} />}
      {typeof promptFile === 'string' && (
        <p>
          {t('workflowTrust.promptFile')} <code><HiddenText text={promptFile} /></code>
        </p>
      )}
      <Rest value={other} />
      <Rest value={extra} />
    </li>
  );
}

const stepsOf = (w: WorkflowTrustInfo['workflow'], role: string): string => [...new Set(stepRoleUses(w).flatMap((u) => (u.role === role ? [u.step.id] : [])))].join(', ');

export function TrustContent({ info }: { info: WorkflowTrustInfo }) {
  const { t } = useTranslation('f12');
  const w = info.workflow;
  return (
    <div className="wt-content">
      <p className="wt-warn">{t(info.source === 'user' ? 'workflowTrust.introUser' : 'workflowTrust.intro')}</p>
      <h4>
        <HiddenText text={w.title} /> <code className="wt-path"><HiddenText text={info.file.path} /></code>
      </h4>
      {w.description !== undefined && <p className="wt-hint"><HiddenText text={w.description} /></p>}
      {info.configSha !== null && (
        <p className="wt-meta">
          {t('workflowTrust.commit')} <code title={info.configSha}>{info.configSha.slice(0, 12)}</code>
        </p>
      )}
      <Review r={info.file} />
      {info.notices.map((n, i) => (
        <div key={i} className="wt-warn" role="note">
          <NoticeLine n={n} />
        </div>
      ))}
      <WorkflowSettings workflow={w} />
      <section aria-label={t('workflowTrust.steps')}>
        <h5>{t('workflowTrust.steps')}</h5>
        <ol className="wt-steps">{w.steps.map((s) => <StepItem key={s.id} s={s} />)}</ol>
      </section>
      {info.prompts.length > 0 && (
        <section aria-label={t('workflowTrust.prompts')}>
          <h5>{t('workflowTrust.prompts')}</h5>
          <ul className="wt-files">{info.prompts.map((p) => <FileItem key={p.promptFile} head={p.promptFile} f={p} />)}</ul>
        </section>
      )}
      {info.commands && info.commands.length > 0 && (
        <section aria-label={t('workflowTrust.commands')}>
          <h5>{t('workflowTrust.commands')}</h5>
          <ul className="wt-files">{info.commands.map((c) => <FileItem key={c.command} head={`/${c.command}`} f={c} />)}</ul>
        </section>
      )}
      {info.roles && info.roles.length > 0 && (
        <section aria-label={t('workflowTrust.roles')}>
          <h5>{t('workflowTrust.roles')}</h5>
          <p className="wt-hint">{t('workflowTrust.rolesHint')}</p>
          <ul className="wt-files">{info.roles.map((r) => <FileItem key={r.role} head={r.role} f={r} steps={stepsOf(w, r.role)} />)}</ul>
        </section>
      )}
    </div>
  );
}
