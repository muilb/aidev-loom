// Tab đang mở của màn soạn, và chọn một lỗi thì tới đúng tab (F05 R4, R6; T-05-29, T-05-30). Danh sách lỗi nằm ngoài các tab.
import { useRef, useState, type RefCallback, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { IssuePlace } from '../../../components/editor/index.tsx';
import type { PromptFile } from './prompt-files.ts';
import { tabOf, WORKFLOW } from './PromptTabs.tsx';
import { refusedPrompt } from './useSaveWorkflow.ts';
import { fileKey } from './yaml-text.ts';

export interface FileTabs {
  chosen: string;
  onChoose(tab: string): void;
  /** Làm `apply` rồi mở tab của file `path` và đưa focus vào đó. */
  openFile(path: string, apply: () => void): void;
  /** Khung chứa các tab. */
  ref: RefObject<HTMLDivElement | null>;
  /** Chỗ của danh sách lỗi. */
  issuesRef: RefCallback<HTMLDivElement>;
  issuePlace: IssuePlace;
}

/** `saveError`: lần lưu bị từ chối vì một file prompt thì mở tab của file đó; focus ở nguyên chỗ người dùng bấm. */
export function useFileTabs(files: readonly PromptFile[], saveError: unknown): FileTabs {
  const [chosen, setChosen] = useState(WORKFLOW);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [seen, setSeen] = useState<unknown>(null);
  if (saveError !== seen) {
    setSeen(saveError);
    const prompt = refusedPrompt(saveError);
    if (prompt !== null) setChosen(tabOf({ key: fileKey(prompt.path) }));
  }
  const root = useRef<HTMLDivElement>(null);
  const focusPanel = () => root.current?.querySelector<HTMLElement>('[role=tabpanel]:not([hidden])')?.focus();
  return {
    chosen,
    onChoose: setChosen,
    openFile(path, apply) {
      flushSync(() => {
        apply();
        setChosen(tabOf({ key: fileKey(path) }));
      });
      focusPanel();
    },
    ref: root,
    issuesRef: setHost,
    issuePlace: {
      host,
      onPick(issue, jump) {
        const file = issue.file === undefined ? undefined : files.find((f) => f.key === fileKey(issue.file ?? ''));
        // Ô soạn đang bị giấu thì không nhận focus: đổi tab xong rồi mới đi tiếp.
        flushSync(() => setChosen(file ? tabOf(file) : WORKFLOW));
        if (file) focusPanel();
        else jump();
      },
      // Người dùng có thể đang ở tab prompt: ở nguyên tab đó.
      onEmpty: focusPanel,
    },
  };
}
