// Nối khối workflow nháp trong hội thoại với màn xem bản nháp (F04 R12, F05 R12; T-05-45): khối nào đang mở, và tin nhờ AI sửa.
import type { SessionDetail, WorkflowDraftBlock } from '@aidev/contracts';
import { lazy, Suspense, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { DraftComposer } from '../../board/drafts/useDraftMessage.ts';
import type { KitChat, WorkflowDraftActions } from './draft-context.ts';
import type { DraftRef } from './draft-ref.ts';
import type { WorkflowComposer } from './useWorkflowMessage.ts';

// Chỉ người mở bản nháp mới cần, nên không nằm trong gói của màn chat.
const WorkflowDraftView = lazy(() => import('./WorkflowDraftView.tsx'));

/** Tin nhờ sửa, bỏ bớt lỗi ở cuối cho vừa một tin; còn một lỗi mà vẫn dài thì cắt lỗi đó. */
export function fixText(intro: string, problems: readonly string[], left: DraftComposer['left']): string {
  const join = (lines: readonly string[]) => [intro, ...lines.map((l) => `- ${l}`)].join('\n');
  const over = (text: string) => Math.max(0, -(left(text) ?? 0));
  const lines = [...problems];
  while (lines.length > 1 && over(join(lines)) > 0) lines.pop();
  const text = join(lines);
  return text.slice(0, text.length - over(text));
}

export interface WorkflowDraftHost {
  actions: WorkflowDraftActions;
  /** Màn xem bản nháp, hiện thay hội thoại; null = không mở khối nào. */
  view: ReactNode;
}

export function useChatDraft({ id: sessionId, projectId, attachments = [] }: Pick<SessionDetail, 'id' | 'projectId' | 'attachments'>, message: WorkflowComposer | undefined, chat: Pick<WorkflowDraftActions, 'canSend' | 'answering'> & Pick<KitChat, 'send' | 'agent'>): WorkflowDraftHost | null {
  const { t } = useTranslation('f05');
  const [opened, setOpened] = useState<{ block: WorkflowDraftBlock; from: DraftRef } | null>(null);
  const returnFocus = useRef(false);
  if (projectId === null || message === undefined) return null;
  const { canSend, answering, send, agent } = chat;
  const ask: WorkflowDraftActions['ask'] = (text, sources) => send(() => message.build(text, sources));
  const close = () => {
    returnFocus.current = true;
    setOpened(null);
  };
  return {
    actions: { canSend, answering, ask, kit: { projectId, sessionId, agent, canSend, attached: attachments.map((a) => a.name), send }, open: (block, at) => setOpened({ block, from: { sessionId, ...at } }), returnFocus },
    view: opened && (
      <Suspense fallback={<p role="status">{t('common:status.loading')}</p>}>
        <WorkflowDraftView projectId={projectId} {...opened} canSend={canSend} ask={(problems) => ask(fixText(t('aiBlock.fixMessage'), problems, message.left))} onClose={close} />
      </Suspense>
    ),
  };
}
