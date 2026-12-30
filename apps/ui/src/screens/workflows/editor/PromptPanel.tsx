// Phần trong tab của một file prompt (F05 R6; T-05-30, T-05-38): soạn chữ, tạo file, và các lựa chọn khi file đang có trên đĩa.
import { useState, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LazyCodeEditor, type Completions, type EditorIssue } from '../../../components/editor/index.tsx';
import { visibleName } from '../../sessions/common/visibleText.ts';
import { otherUsers } from './opened-prompts.ts';
import type { PromptFile } from './prompt-files.ts';
import { Path, useProblemText } from './PromptText.tsx';
import { RenamePrompt } from './RenamePrompt.tsx';
import type { Missing, OpenPrompts } from './useOpenPrompts.ts';
import type { RefusedPrompt } from './useSaveWorkflow.ts';

const NO_ISSUES: readonly EditorIssue[] = [];
const NO_COMPLETIONS: Completions = () => [];

/** Nút sẽ biến mất sau khi bấm: focus về khung của tab, ô soạn ở ngay sau. */
const thenPanel = (run: () => void) => (e: MouseEvent<HTMLElement>) => {
  const panel = e.currentTarget.closest<HTMLElement>('[role=tabpanel]');
  run();
  panel?.focus();
};

export interface PromptPanelProps {
  file: PromptFile;
  files: readonly PromptFile[];
  prompts: OpenPrompts;
  /** Lần lưu vừa rồi bị từ chối vì chính file này. */
  refused: RefusedPrompt['why'] | null;
  /** `id` của bản đã lưu; null = chưa lưu lần nào. */
  own: string | null;
  onCreate(): void;
  onDiscard(): void;
  onChange(text: string): void;
  /** Chuyển chữ từ file không còn dùng sang file này. */
  onTake(from: PromptFile): void;
  /** Mở tab của file `to` sau khi `apply` đổi tên. */
  onRenamed(to: string, apply: () => void): void;
}

function NoText({ file, files, prompts, onCreate, onTake }: PromptPanelProps) {
  const { t } = useTranslation('f05');
  const problemText = useProblemText();
  if (file.problem) return <p className="wf-error">{problemText(file.problem)}</p>;
  const missing = prompts.missing(file.key);
  if (missing === undefined) return <p role="status">{t('prompts.checking')}</p>;
  if (missing.state === 'unsupported') return <p className="wf-error">{t('prompts.unreadable')}</p>;
  if (missing.state === 'failed') {
    return (
      <p className="wf-error">
        {t('prompts.checkFailed', { code: missing.code })}{' '}
        <button type="button" className="sh-btn" onClick={prompts.retry}>
          {t('list.retry')}
        </button>
      </p>
    );
  }
  const left = files.filter((f) => !f.used && f.text !== null && f.text !== '');
  const from = left.length === 1 ? left[0] : undefined;
  return (
    <>
      <p>{t('prompts.absent')}</p>
      <div className="wf-disk-actions">
        {from && (
          <button type="button" className="sh-btn" onClick={thenPanel(() => onTake(from))}>
            <bdi>{t('prompts.take', { file: visibleName(from.path) })}</bdi>
          </button>
        )}
        <button type="button" className="sh-btn" onClick={thenPanel(onCreate)}>
          {t('prompts.create')}
        </button>
      </div>
    </>
  );
}

/** File đã đổi trên đĩa sau khi mở: lấy bản mới, hay giữ chữ của mình và tính là sửa từ bản mới. */
function ChangedBox({ file, prompts, onDone }: { file: PromptFile; prompts: OpenPrompts; onDone(result: Missing | null): void }) {
  const { t } = useTranslation('f05');
  const [busy, setBusy] = useState(false);
  const choose = (choice: 'load' | 'keep') => async (e: MouseEvent<HTMLElement>) => {
    if (busy) return;
    const panel = e.currentTarget.closest<HTMLElement>('[role=tabpanel]');
    setBusy(true);
    const result = await prompts.reopen(file, choice);
    setBusy(false);
    onDone(result);
    // Nút vừa bấm mất cùng khung này nên focus rơi về trang; người dùng đã sang chỗ khác thì không kéo về.
    if (document.activeElement === document.body) panel?.focus();
  };
  return (
    <section className="wf-disk" aria-label={t('prompts.changedTitle')}>
      <p className="sh-warn-line">⚠ {t('prompts.changed')}</p>
      <p>{t('prompts.changedAbout')}</p>
      <div className="wf-disk-actions">
        <button type="button" className="sh-btn" aria-disabled={busy} onClick={(e) => void choose('load')(e)}>
          {t('prompts.reload')}
        </button>
        <button type="button" className="sh-btn" aria-disabled={busy} onClick={(e) => void choose('keep')(e)}>
          {t('prompts.keep')}
        </button>
      </div>
    </section>
  );
}

function UsedByOthers({ users, children }: { users: readonly string[]; children: ReactNode }) {
  const { t } = useTranslation('f05');
  return (
    <section className="wf-disk" aria-label={t('prompts.sharedTitle')}>
      <p className="sh-warn-line">⚠ {t(users.length > 0 ? 'prompts.shared' : 'prompts.sharedUnknown')}</p>
      {users.length > 0 && (
        <ul className="wf-error-files">
          {users.map((id) => (
            <li key={id}>
              <Path path={id} />
            </li>
          ))}
        </ul>
      )}
      <p>{t('prompts.sharedAbout')}</p>
      {children}
    </section>
  );
}

export function PromptPanel(props: PromptPanelProps) {
  const { file, files, prompts, refused, own, onDiscard, onChange, onRenamed } = props;
  const { t } = useTranslation('f05');
  const [result, setResult] = useState<Missing | null>(null);
  if (file.text === null) {
    return (
      <div className="wf-prompt-new">
        <p>
          <Path path={file.path} />
        </p>
        <NoText {...props} />
      </div>
    );
  }
  const others = file.opened === null ? [] : otherUsers(file.opened, own);
  const shared = file.used && (refused === 'inUse' || others === null || others.length > 0);
  const rename = <RenamePrompt file={file} files={files} prompts={prompts} onRenamed={onRenamed} />;
  return (
    <>
      <div className="wf-prompt-head">
        <Path path={file.path} />
        {!file.used && <span className="sh-warn-line">⚠ {t(file.typed ? 'prompts.unusedTyped' : 'prompts.unused')}</span>}
        {file.opened && file.used && !shared && <span className="sh-hint">{t('prompts.opened')}</span>}
        {file.typed && (!file.used || shared) && (
          <button type="button" className="sh-btn" onClick={shared ? thenPanel(onDiscard) : onDiscard}>
            {t('prompts.discard')}
          </button>
        )}
      </div>
      <div role="status" className="wf-disk-notice">
        {result && <p className={result.state === 'gone' ? 'sh-hint' : 'wf-error'}>{result.state === 'failed' ? t('prompts.checkFailed', { code: result.code }) : t(result.state === 'gone' ? 'prompts.reopenGone' : 'prompts.unreadable')}</p>}
      </div>
      {refused === 'changed' && <ChangedBox file={file} prompts={prompts} onDone={setResult} />}
      {shared && <UsedByOthers users={others ?? []}>{rename}</UsedByOthers>}
      {refused === 'exists' && !shared && rename}
      <div className="wf-prompt-box">
        <LazyCodeEditor language="text" readOnly={shared} label={t('prompts.text', { path: visibleName(file.path) })} text={file.text} issues={NO_ISSUES} completions={NO_COMPLETIONS} onChange={onChange} />
      </div>
    </>
  );
}
