// Phần hiện lệnh của màn tin cậy (F12 R2, R2b; AC-12-25): diff thêm / đổi / bỏ kèm file, commit, tác giả; toàn bộ lệnh ở
// commit cấu hình. Chữ do repo đặt: không rút gọn, ký tự vô hình / điều khiển hiện thành `⟨U+XXXX⟩` (INV-21).
import type { ProjectConfigOutput, TrustCommand, TrustInfo } from '@aidev/contracts';
import { type ReactNode, createContext, useContext } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleCommand, visibleName } from '../sessions/common/visibleText.ts';
import { changeParts, diffProblem, guardSource, isTruncated } from './trust-model.ts';

type Diff = NonNullable<TrustInfo['diff']>;
type LastCommit = Diff['added'][number]['lastCommit'];

/** `project.config` để biết guard khai ở bản nhóm hay ở commit cấu hình; chưa đọc được → không hiện nguồn. */
const ConfigContext = createContext<ProjectConfigOutput | undefined>(undefined);

const shortSha = (sha: string) => sha.slice(0, 12);

function CommandHead({ command }: { command: TrustCommand }) {
  const { t } = useTranslation('f12');
  const source = guardSource(command, useContext(ConfigContext));
  return (
    <span>
      <strong>
        <bdi>{t(`projects.review.kind.${command.kind}`, { name: visibleName(command.name) })}</bdi>
      </strong>{' '}
      <code className="pj-hint">
        <bdi>{visibleName(command.file)}</bdi>
      </code>
      {source !== null && <span className="pj-hint"> {t(`projects.review.source.${source}`)}</span>}
    </span>
  );
}

const Run = ({ children }: { children: ReactNode }) => <code className="pj-cmd">{children}</code>;

/** Biến môi trường lệnh được nhận (F10 R6e): nêu từng tên, và nói agent hay bước khác không nhận. */
function EnvNames({ command, changed }: { command: TrustCommand; changed?: TrustCommand }) {
  const { t } = useTranslation('f12');
  if (!command.env) return changed?.env ? <div className="pj-hint">{t('projects.review.noEnv')}</div> : null;
  return (
    <div className="pj-hint pj-env">
      {t('projects.review.env')}{' '}
      {command.env.map((name, i) => (
        <span key={name}>
          {i > 0 && ', '}
          <code>{changed && !changed.env?.includes(name) ? <mark>{visibleCommand(name)}</mark> : visibleCommand(name)}</code>
        </span>
      ))}
      <br />
      {t('projects.review.envOnly')}
    </div>
  );
}

function CommitLine({ commit }: { commit: LastCommit }) {
  const { t } = useTranslation('f12');
  // Engine không đọc được `git log` thì trả commit cấu hình với tác giả rỗng: không hiện nó như commit đã đổi file.
  if (commit.author === '') return <span className="pj-warn">{t('projects.review.lastCommitUnknown')}</span>;
  return (
    <span className="pj-hint">
      {t('projects.review.lastCommit')} <code title={commit.sha}>{shortSha(commit.sha)}</code> · <bdi>{visibleName(commit.author)}</bdi>
    </span>
  );
}

function ChangedItem({ change }: { change: Diff['changed'][number] }) {
  const { t } = useTranslation('f12');
  const p = changeParts(visibleCommand(change.before.run), visibleCommand(change.after.run));
  const run = (middle: string) => (
    <Run>
      {p.head}
      {middle !== '' && <mark>{middle}</mark>}
      {p.tail}
    </Run>
  );
  return (
    <li>
      <CommandHead command={change.after} />
      <span className="pj-cmd-label">{t('projects.review.before')}</span>
      {run(p.before)}
      <EnvNames command={change.before} changed={change.after} />
      <span className="pj-cmd-label">{t('projects.review.after')}</span>
      {run(p.after)}
      <EnvNames command={change.after} changed={change.before} />
      <CommitLine commit={change.lastCommit} />
    </li>
  );
}

function DiffGroup({ title, children }: { title: string; children: ReactNode[] }) {
  if (children.length === 0) return null;
  return (
    <section aria-label={title}>
      <h5>{title}</h5>
      <ul className="pj-commands">{children}</ul>
    </section>
  );
}

function TrustDiffView({ diff }: { diff: Diff }) {
  const { t } = useTranslation('f12');
  const plain = (c: Diff['added'][number], i: number) => (
    <li key={i}>
      <CommandHead command={c} />
      <Run>{visibleCommand(c.run)}</Run>
      <EnvNames command={c} />
      <CommitLine commit={c.lastCommit} />
    </li>
  );
  return (
    <>
      <DiffGroup title={t('projects.review.changed', { n: diff.changed.length })}>
        {diff.changed.map((c, i) => (
          <ChangedItem key={i} change={c} />
        ))}
      </DiffGroup>
      <DiffGroup title={t('projects.review.added', { n: diff.added.length })}>{diff.added.map(plain)}</DiffGroup>
      <DiffGroup title={t('projects.review.removed', { n: diff.removed.length })}>{diff.removed.map(plain)}</DiffGroup>
    </>
  );
}

function AllCommands({ commands }: { commands: TrustCommand[] }) {
  const { t } = useTranslation('f12');
  if (commands.length === 0) return <p className="pj-hint">{t('projects.review.noCommands')}</p>;
  return (
    <>
      <p className="pj-warn">{t('projects.review.commandsWarn')}</p>
      <ul className="pj-commands">
        {commands.map((c, i) => (
          // Khoá theo vị trí: hai lệnh cùng loại, tên, file vẫn hiện đủ cả hai.
          <li key={i}>
            <CommandHead command={c} />
            <Run>{visibleCommand(c.run)}</Run>
            <EnvNames command={c} />
          </li>
        ))}
      </ul>
    </>
  );
}

export function TrustCommands({ info, config }: { info: TrustInfo; config: ProjectConfigOutput | undefined }) {
  const { t } = useTranslation('f12');
  const problem = diffProblem(info);
  return (
    <ConfigContext.Provider value={config}>
      <p>
        {t('projects.review.configCommit')}{' '}
        {info.configSha === null ? t('projects.review.configCommitUnknown') : <code title={info.configSha}>{shortSha(info.configSha)}</code>}
      </p>
      {info.state === 'needs_retrust' && (
        <>
          <h4>{t('projects.review.diff')}</h4>
          {problem !== null && <p className="pj-warn">{t(`projects.review.diffProblem.${problem}`)}</p>}
          {info.diff && <TrustDiffView diff={info.diff} />}
        </>
      )}
      <h4>{t('projects.review.config')}</h4>
      {info.files.length === 0 ? (
        <p className="pj-hint">{t('projects.review.noConfig')}</p>
      ) : (
        <ul>
          {info.files.map((f) => (
            <li key={f}>
              <code>
                <bdi>{visibleName(f)}</bdi>
              </code>
            </li>
          ))}
        </ul>
      )}
      <h4>{t('projects.review.commands')}</h4>
      <AllCommands commands={info.commands} />
      {isTruncated(info) && (
        <p className="pj-error" role="alert">
          {t('projects.review.truncated')}
        </p>
      )}
    </ConfigContext.Provider>
  );
}
