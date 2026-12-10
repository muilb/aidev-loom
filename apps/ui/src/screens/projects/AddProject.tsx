// Thêm project (F12 R1, R2): chọn thư mục (hộp thoại OS qua bridge desktop, README phase1 Q7) → `project.register`
// → màn xác nhận: cảnh báo, cấu hình đọc từ commit cấu hình, toàn bộ lệnh sẽ chạy trên máy → "Tin cậy project này".
import type { ApiError, ApiOutput } from '@aidev/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { useProjectCommand } from './hooks.ts';

type Registered = ApiOutput<'project.register'>;

export interface AddProjectProps {
  /** Hộp thoại chọn thư mục; vắng (dev trong trình duyệt, không có bridge) → ô nhập đường dẫn. */
  pickFolder: (() => Promise<string | null>) | undefined;
  onDone(projectId: string): void;
  onCancel(): void;
}

function RegisterError({ error, onUseRoot }: { error: ApiError; onUseRoot(root: string): void }) {
  const { t } = useTranslation('f12');
  const root = error.details?.['repoRoot'];
  const known = ['not_repo_root', 'no_commits', 'duplicate'].includes(error.reason ?? '');
  return (
    <div className="pj-error" role="alert">
      <p>{known ? t(`projects.register.${error.reason}`) : t('projects.register.failed', { code: error.code })}</p>
      {typeof root === 'string' && (
        <p>
          {t('projects.register.repoRoot')} <code>{root}</code>{' '}
          <button type="button" onClick={() => onUseRoot(root)}>
            {t('projects.register.useRoot')}
          </button>
        </p>
      )}
    </div>
  );
}

function PickStep({ pickFolder, onPath, onCancel, busy }: { pickFolder: AddProjectProps['pickFolder']; onPath(p: string): void; onCancel(): void; busy: boolean }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const [path, setPath] = useState('');
  return (
    <div className="pj-row">
      {pickFolder ? (
        <button type="button" disabled={busy} onClick={() => void pickFolder().then((p) => p && onPath(p))}>
          {t('projects.register.pick')}
        </button>
      ) : (
        <form className="pj-row" onSubmit={(e) => (e.preventDefault(), path.trim() && onPath(path.trim()))}>
          <label htmlFor={id}>{t('projects.register.pathLabel')}</label>
          <input id={id} type="text" value={path} onChange={(e) => setPath(e.target.value)} />
          <button type="submit" disabled={busy}>
            {t('projects.register.submit')}
          </button>
        </form>
      )}
      <button type="button" onClick={onCancel}>
        {t('projects.cancel')}
      </button>
    </div>
  );
}

function TrustReview({ reg, onDone }: { reg: Registered; onDone(): void }) {
  const { t } = useTranslation('f12');
  const trust = useProjectCommand('project.trust');
  const { commands, files } = reg.trust;
  return (
    <div className="pj-review">
      <h3>{t('projects.review.title', { name: reg.project.name })}</h3>
      {reg.warnings.length > 0 && (
        <ul className="pj-warnings">
          {reg.warnings.map((w) => (
            <li key={w}>{t(`projects.warning.${w}`)}</li>
          ))}
        </ul>
      )}
      <h4>{t('projects.review.config')}</h4>
      {files.length === 0 ? <p className="pj-hint">{t('projects.review.noConfig')}</p> : <ul>{files.map((f) => <li key={f}><code>{f}</code></li>)}</ul>}
      <h4>{t('projects.review.commands')}</h4>
      {commands.length === 0 ? (
        <p className="pj-hint">{t('projects.review.noCommands')}</p>
      ) : (
        <>
          <p className="pj-warn">{t('projects.review.commandsWarn')}</p>
          <ul className="pj-commands">
            {commands.map((c) => (
              <li key={`${c.kind}:${c.name}`}>
                {t(`projects.review.kind.${c.kind}`, { name: c.name })} <code>{c.run}</code> <span className="pj-hint">{c.file}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {trust.isError && (
        <p className="pj-error" role="alert">
          {t('projects.register.failed', { code: toApiError(trust.error).code })}
        </p>
      )}
      <div className="pj-row">
        <button type="button" className="pj-primary" disabled={trust.isPending} onClick={() => trust.mutate({ projectId: reg.project.id, configSha: reg.trust.configSha, commandsHash: reg.trust.commandsHash }, { onSuccess: onDone })}>
          {t('projects.review.trust')}
        </button>
        <button type="button" onClick={onDone}>
          {t('projects.review.later')}
        </button>
      </div>
    </div>
  );
}

export function AddProject({ pickFolder, onDone, onCancel }: AddProjectProps) {
  const { t } = useTranslation('f12');
  const register = useProjectCommand('project.register');
  const reg = register.data;
  return (
    <section className="pj-add-panel" aria-labelledby="pj-add-title">
      <h2 id="pj-add-title">{t('projects.register.title')}</h2>
      {reg ? (
        <TrustReview reg={reg} onDone={() => onDone(reg.project.id)} />
      ) : (
        <>
          <PickStep pickFolder={pickFolder} busy={register.isPending} onCancel={onCancel} onPath={(path) => register.mutate({ path })} />
          {register.isError && <RegisterError error={toApiError(register.error)} onUseRoot={(path) => register.mutate({ path })} />}
        </>
      )}
    </section>
  );
}
