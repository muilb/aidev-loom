// Tab của file workflow và của từng file prompt (F05 R6, AC-05-10; T-05-30). Mọi tab sửa chung một bản nháp nên Lưu một lần cho cả nhóm.
import { WORKFLOW_TRUST_LIMITS } from '@aidev/contracts';
import { Tabs } from 'radix-ui';
import { useRef, type ReactNode, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { LazyCodeEditor, type Completions, type EditorIssue } from '../../../components/editor/index.tsx';
import { visibleName } from '../../sessions/common/visibleText.ts';
import { withoutTyped, withPrompt, type PromptFile, type PromptProblem } from './prompt-files.ts';
import type { WorkflowDraftState } from './useWorkflowDraft.ts';

const NO_ISSUES: readonly EditorIssue[] = [];
const NO_COMPLETIONS: Completions = () => [];
export const WORKFLOW = 'workflow';
/** Giá trị của tab thành `id` trong trang nên không được có khoảng trắng. */
export const tabOf = (f: Pick<PromptFile, 'key'>) => `file-${encodeURIComponent(f.key)}`;

function Path({ path }: { path: string }) {
  return (
    <code>
      <bdi>{visibleName(path)}</bdi>
    </code>
  );
}

function useProblemText() {
  const { t } = useTranslation('f05');
  return (problem: PromptProblem) => t(`prompts.problem.${problem}`, { kb: WORKFLOW_TRUST_LIMITS.promptBytes / 1024, total: WORKFLOW_TRUST_LIMITS.promptTotalBytes / 1024 });
}

/** Các file làm nút Lưu tắt: hiện dưới ô soạn, thấy được từ mọi tab. */
export function BlockedPrompts({ files }: { files: readonly PromptFile[] }) {
  const { t } = useTranslation('f05');
  const text = useProblemText();
  return (
    <div role="status" className="wf-blocked">
      {files.length > 0 && <p>{t('prompts.blocked')}</p>}
      {files.map((f) => (
        <p key={f.key}>
          <Path path={f.path} /> {f.problem && text(f.problem)}
        </p>
      ))}
    </div>
  );
}

interface FileProps {
  file: PromptFile;
  onCreate(): void;
  onDiscard(): void;
  onChange(text: string): void;
}

function PromptPanel({ file, onCreate, onDiscard, onChange }: FileProps) {
  const { t } = useTranslation('f05');
  const problemText = useProblemText();
  if (file.text === null) {
    return (
      <div className="wf-prompt-new">
        <p>
          <Path path={file.path} />
        </p>
        {file.problem ? (
          <p className="wf-error">{problemText(file.problem)}</p>
        ) : (
          <>
            <p>{t('prompts.absent')}</p>
            <button
              type="button"
              className="sh-btn"
              onClick={(e) => {
                // Nút này sẽ biến mất: focus về khung của tab, ô soạn ở ngay sau.
                const panel = e.currentTarget.closest<HTMLElement>('[role=tabpanel]');
                onCreate();
                panel?.focus();
              }}
            >
              {t('prompts.create')}
            </button>
          </>
        )}
      </div>
    );
  }
  return (
    <>
      <div className="wf-prompt-head">
        <Path path={file.path} />
        {!file.used && <span className="sh-warn-line">⚠ {t(file.typed ? 'prompts.unusedTyped' : 'prompts.unused')}</span>}
        {!file.used && file.typed && (
          <button type="button" className="sh-btn" onClick={onDiscard}>
            {t('prompts.discard')}
          </button>
        )}
      </div>
      <div className="wf-prompt-box">
        <LazyCodeEditor language="text" label={t('prompts.text', { path: visibleName(file.path) })} text={file.text} issues={NO_ISSUES} completions={NO_COMPLETIONS} onChange={onChange} />
      </div>
    </>
  );
}

function TabLabel({ file, short }: { file: PromptFile; short: boolean }) {
  const { t } = useTranslation('f05');
  return (
    <>
      <bdi>{visibleName(short ? (file.path.split('/').at(-1) ?? file.path) : file.path)}</bdi>
      {file.text === null && <span className="sh-nav-note"> {t('prompts.markAbsent')}</span>}
      {!file.used && <span className="sh-nav-note"> {t('prompts.markUnused')}</span>}
      {file.changed && (
        <span className="sh-nav-note" title={t('prompts.markChanged')}>
          {' '}
          <span aria-hidden="true">●</span>
          <span className="visually-hidden">{t('prompts.markChanged')}</span>
        </span>
      )}
    </>
  );
}

export interface PromptTabsProps {
  state: WorkflowDraftState;
  files: readonly PromptFile[];
  /** Giá trị của tab đang chọn. */
  chosen: string;
  onChoose(tab: string): void;
  ref?: Ref<HTMLDivElement>;
  /** Ô soạn YAML. */
  children: ReactNode;
}

export function PromptTabs({ state, files, chosen, onChoose, ref, children }: PromptTabsProps) {
  const { t } = useTranslation('f05');
  const first = useRef<HTMLButtonElement>(null);
  // File của tab đang mở không còn (đổi đường dẫn, hoàn tác): về tab workflow.
  const active = files.some((f) => tabOf(f) === chosen) ? chosen : WORKFLOW;
  const names = files.map((f) => f.key.split('/').at(-1));
  const draft = state.text;
  return (
    <Tabs.Root ref={ref} className="wf-files" value={active} onValueChange={onChoose}>
      <Tabs.List className="wf-tabs" aria-label={t('prompts.tabs')}>
        <Tabs.Trigger ref={first} value={WORKFLOW}>
          {t('prompts.workflow')}
        </Tabs.Trigger>
        {files.map((f, i) => (
          <Tabs.Trigger key={f.key} value={tabOf(f)} title={visibleName(f.path)}>
            <TabLabel file={f} short={names.indexOf(names[i]) === names.lastIndexOf(names[i])} />
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      {/* Luôn gắn: sang tab khác rồi quay lại vẫn hoàn tác được bằng Ctrl+Z. */}
      <Tabs.Content className="wf-tab-panel" value={WORKFLOW} forceMount hidden={active !== WORKFLOW} tabIndex={-1}>
        {children}
      </Tabs.Content>
      {draft !== null &&
        files.map((f) => (
          <Tabs.Content key={f.key} className="wf-tab-panel" value={tabOf(f)} tabIndex={-1}>
            <PromptPanel
              file={f}
              onCreate={() => state.edit({ prompts: withPrompt(draft, f, '').prompts })}
              onDiscard={() => {
                state.edit(withoutTyped(draft, state.disk, f.key));
                first.current?.focus();
              }}
              onChange={(text) => state.edit(withPrompt(draft, f, text))}
            />
          </Tabs.Content>
        ))}
    </Tabs.Root>
  );
}
