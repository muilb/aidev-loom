// Thư mục được đọc thêm của project (`readAllow`, chỉ đọc; F12 R15, 02 §7.3; T-12-30).
import { ProjectSettingsPatchSchema, type Project } from '@aidev/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectCommand } from './hooks.ts';
import { READ_ALLOW_MAX, sameFolder } from './security-model.ts';
import { SaveStatus } from './SecurityParts.tsx';

export type PickFolder = (() => Promise<string | null>) | undefined;

/** Hộp thoại chọn thư mục của desktop; vắng (chạy trong trình duyệt) → ô nhập đường dẫn. */
function AddFolder({ pickFolder, disabled, onPath }: { pickFolder: PickFolder; disabled: boolean; onPath(p: string): void }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const [text, setText] = useState('');
  const [picking, setPicking] = useState(false);
  if (pickFolder) {
    const pick = async () => {
      setPicking(true);
      try {
        const p = await pickFolder();
        if (p) onPath(p);
      } finally {
        setPicking(false);
      }
    };
    return (
      <button type="button" className="sh-btn" disabled={disabled || picking} onClick={() => void pick()}>
        {t('projects.security.allow.add')}
      </button>
    );
  }
  return (
    <form className="pj-row" onSubmit={(e) => (e.preventDefault(), text.trim() && onPath(text.trim()), setText(''))}>
      <label htmlFor={id}>{t('projects.security.allow.path')}</label>
      <input id={id} className="sh-input" type="text" value={text} onChange={(e) => setText(e.target.value)} />
      <button type="submit" className="sh-btn" disabled={disabled}>
        {t('projects.security.allow.add')}
      </button>
    </form>
  );
}

export function ReadAllowSection({ project, pickFolder }: { project: Project; pickFolder: PickFolder }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const update = useProjectCommand('project.update');
  const [problem, setProblem] = useState<'duplicate' | 'invalid' | null>(null);
  const dirs = project.settings.readAllow;
  const save = (readAllow: string[]) => update.mutate({ projectId: project.id, settings: { readAllow } });

  function add(path: string) {
    const next = [...dirs, path];
    const bad = dirs.some((d) => sameFolder(d, path)) ? 'duplicate' : ProjectSettingsPatchSchema.safeParse({ readAllow: next }).success ? null : 'invalid';
    setProblem(bad);
    if (bad === null) save(next);
  }

  return (
    <section className="sh-card" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>{t('projects.security.allow.title')}</h3>
      <p className="pj-hint">{t('projects.security.allow.hint')}</p>
      {dirs.length === 0 ? (
        <p>{t('projects.security.allow.empty')}</p>
      ) : (
        <ul className="pj-cleanup-list" aria-labelledby={`${id}-title`}>
          {dirs.map((d) => (
            <li key={d}>
              <code>{d}</code>{' '}
              <button type="button" className="sh-btn" disabled={update.isPending} aria-label={t('projects.security.allow.removeLabel', { path: d })} onClick={() => save(dirs.filter((x) => x !== d))}>
                {t('projects.security.allow.remove')}
              </button>
            </li>
          ))}
        </ul>
      )}
      {dirs.length < READ_ALLOW_MAX ? (
        <AddFolder pickFolder={pickFolder} disabled={update.isPending} onPath={add} />
      ) : (
        <p className="pj-warn">{t('projects.security.allow.full', { max: READ_ALLOW_MAX })}</p>
      )}
      {problem && (
        <p className="pj-error" role="alert">
          {t(`projects.security.allow.${problem}`)}
        </p>
      )}
      <SaveStatus update={update} />
    </section>
  );
}
