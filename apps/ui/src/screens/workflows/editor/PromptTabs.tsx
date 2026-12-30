// Tab của file workflow và của từng file prompt (F05 R6, AC-05-10; T-05-30). Mọi tab sửa chung một bản nháp nên Lưu một lần cho cả nhóm.
import { Tabs } from 'radix-ui';
import { useRef, type ReactNode, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../../sessions/common/visibleText.ts';
import { withMovedText } from './opened-prompts.ts';
import { withoutTyped, withPrompt, type PromptFile } from './prompt-files.ts';
import { PromptPanel } from './PromptPanel.tsx';
import { Path, useProblemText } from './PromptText.tsx';
import type { OpenPrompts } from './useOpenPrompts.ts';
import type { RefusedPrompt } from './useSaveWorkflow.ts';
import type { WorkflowDraftState } from './useWorkflowDraft.ts';
import { fileKey } from './yaml-text.ts';

export const WORKFLOW = 'workflow';
/** Giá trị của tab thành `id` trong trang nên không được có khoảng trắng. */
export const tabOf = (f: Pick<PromptFile, 'key'>) => `file-${encodeURIComponent(f.key)}`;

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
  openFile(path: string, apply: () => void): void;
  prompts: OpenPrompts;
  refused: RefusedPrompt | null;
  ref?: Ref<HTMLDivElement>;
  /** Ô soạn YAML. */
  children: ReactNode;
}

export function PromptTabs({ state, files, chosen, onChoose, openFile, prompts, refused, ref, children }: PromptTabsProps) {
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
              files={files}
              prompts={prompts}
              refused={refused && fileKey(refused.path) === f.key ? refused.why : null}
              own={draft.hash === null ? null : state.id}
              onCreate={() => state.edit({ prompts: withPrompt(draft, f, '').prompts })}
              onDiscard={() => {
                state.edit(withoutTyped(draft, state.disk, f.key));
                // File còn dùng thì tab này còn.
                if (!f.used) first.current?.focus();
              }}
              onTake={(from) => state.edit((now) => withMovedText(now, state.disk, from.key, f))}
              onRenamed={openFile}
              onChange={(text) => state.edit(withPrompt(draft, f, text))}
            />
          </Tabs.Content>
        ))}
    </Tabs.Root>
  );
}
