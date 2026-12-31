// Ô soạn và hàng lưu (F05 R4, R8; T-05-28). `issues` và `completions` do T-05-29 truyền vào.
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LazyCodeEditor, type Completions, type EditorIssue } from '../../../components/editor/index.tsx';
import { SaveBar } from '../../../components/SaveBar.tsx';
import { CopiedList, CopiedPrompts } from './CopiedPrompts.tsx';
import { ConfirmSaveDialog } from './ConfirmSaveDialog.tsx';
import { DiscardDialog } from './DiscardDialog.tsx';
import { DiskChangeBox } from './disk/DiskChangeBox.tsx';
import { blockedFiles, promptFiles } from './prompt-files.ts';
import { BlockedPrompts, PromptTabs } from './PromptTabs.tsx';
import { SaveError } from './SaveError.tsx';
import { useFileTabs } from './useFileTabs.ts';
import { UnusedPromptsDialog } from './UnusedPromptsDialog.tsx';
import { useOpenPrompts } from './useOpenPrompts.ts';
import { refusedPrompt, type SaveWorkflow } from './useSaveWorkflow.ts';
import type { WorkflowDraftState } from './useWorkflowDraft.ts';

const NO_ISSUES: readonly EditorIssue[] = [];
const NO_COMPLETIONS: Completions = () => [];

export interface EditorPaneProps {
  state: WorkflowDraftState;
  save: SaveWorkflow;
  /** Vừa lưu dưới `id` mới nên khung này dựng lại: vẫn báo "Đã lưu". */
  justSaved: boolean;
  /** Đã bỏ bản nháp chưa lưu lần nào; focus về hàng lưu nếu khung này còn. */
  onDiscarded(): void;
  issues?: readonly EditorIssue[];
  completions?: Completions;
}

export function EditorPane({ state, save, justSaved, onDiscarded, issues = NO_ISSUES, completions = NO_COMPLETIONS }: EditorPaneProps) {
  const { t } = useTranslation('f05');
  const [asking, setAsking] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const undo = () => {
    if (state.neverSaved) return setAsking(true);
    save.clear();
    state.reset();
  };
  const files = state.text === null ? [] : promptFiles(state.text, state.disk);
  const blocked = blockedFiles(files);
  const { issuesRef, issuePlace, ...tabs } = useFileTabs(files, save.error);
  const prompts = useOpenPrompts(state, files, save);
  const saved = save.saved || (justSaved && !state.dirty && save.error === null);
  return (
    <div className="wf-editor-pane">
      <DiskChangeBox state={state} save={save} onResolved={() => bar.current?.focus()} />
      <CopiedList draft={state.text} files={files} />
      <PromptTabs state={state} files={files} prompts={prompts} refused={refusedPrompt(save.error)} {...tabs}>
        <LazyCodeEditor label={t('mine.yaml')} text={state.text?.yaml ?? ''} issues={issues} completions={completions} onChange={(yaml) => state.edit({ yaml })} issuePlace={issuePlace} />
      </PromptTabs>
      <div ref={issuesRef} className="wf-issues" />
      <BlockedPrompts files={blocked} />
      <CopiedPrompts state={state} files={files} chosen={tabs.chosen} openFile={tabs.openFile} />
      {state.idChanged && (
        <p className="sh-warn-line" role="status">
          ⚠ {t('mine.idLocked', { id: state.id })}
        </p>
      )}
      <div ref={bar} tabIndex={-1}>
        <SaveBar changes={state.dirty ? 1 : 0} saving={save.saving} valid={!state.idChanged && blocked.length === 0} onUndo={undo} undoLabel={state.neverSaved ? t('mine.discard') : undefined} onSave={save.save}>
          {save.saving ? (
            t('save.saving')
          ) : save.error !== null ? (
            <div className="wf-save-error">
              <SaveError error={save.error} />
            </div>
          ) : (
            saved && t('save.saved')
          )}
        </SaveBar>
      </div>
      <ConfirmSaveDialog text={save.unconfirmed} onClose={save.clear} onConfirm={save.confirm} onReturnFocus={() => bar.current?.focus()} />
      <UnusedPromptsDialog paths={save.unused} onClose={save.clear} onConfirm={save.saveWithoutUnused} onReturnFocus={() => bar.current?.focus()} />
      <DiscardDialog
        open={asking}
        onClose={() => setAsking(false)}
        onConfirm={() => {
          state.reset();
          onDiscarded();
        }}
        onReturnFocus={() => bar.current?.focus()}
      />
    </div>
  );
}
