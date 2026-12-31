// Nút "Nhờ AI gợi ý" ở màn Lập sprint (F17 R49; T-17-90): mở một chat mới của project, kèm danh sách thẻ Backlog. Chưa đổi gì trong kế hoạch.
import { type BoardSnapshot, CHAT_WORKFLOW_ID, suggestMessage } from '@aidev/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Dialog } from 'radix-ui';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogField } from '../../../components/DialogField.tsx';
import { DialogFrame } from '../../../components/DialogFrame.tsx';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { useShell } from '../../../shell/context.tsx';
import { showSession } from '../../../shell/open-session.ts';
import { toColumns } from '../model.ts';

export interface AskSuggestionProps {
  projectId: string;
  board: BoardSnapshot;
  /** Mục tiêu đang có trong kế hoạch, điền sẵn vào ô. */
  goal: string;
  disabled: boolean;
}

type AskDialogProps = AskSuggestionProps & { onDone(): void };

function useAsk({ projectId, board, onDone }: AskDialogProps, text: string) {
  const { t } = useTranslation('f17');
  const engine = useEngine();
  const qc = useQueryClient();
  const shell = useShell();
  const message = suggestMessage({ text, backlog: toColumns(board.cards).backlog.map((c) => c.card), projectKey: board.project.key });
  // Bấm nhanh hai lần thì lần hai tới trước khi màn vẽ lại.
  const sending = useRef(false);
  const ask = useMutation({
    mutationFn: () => engine.call('session.create', { workflowId: CHAT_WORKFLOW_ID, projectId, request: message.text, title: t('suggest.chatTitle', { project: board.project.key }) }),
    onSuccess: ({ session }) => {
      qc.setQueryData(['session.get', session.id], session);
      // Màn Bảng việc vẫn sống khi chuyển màn, nên phải tự đóng hộp: hộp còn mở thì khoá cả app.
      onDone();
      showSession(shell, { id: session.id, projectId });
    },
    onSettled: () => void (sending.current = false),
  });
  const run = () => {
    if (sending.current || message.left < 0) return;
    sending.current = true;
    ask.mutate();
  };
  return { ask, run, over: message.left < 0 ? -message.left : 0 };
}

function AskDialog(props: AskDialogProps) {
  const { t } = useTranslation('f17');
  const [text, setText] = useState(props.goal);
  const { ask, run, over } = useAsk(props, text);
  const error = ask.error && toApiError(ask.error);
  return (
    <DialogFrame
      title={t('suggest.ask')}
      description={t('suggest.askHint')}
      cancel={t('sprint.cancel')}
      submit={t('suggest.askSubmit')}
      blocked={ask.isPending || over > 0}
      error={error ? t('suggest.askFailed', { code: error.reason ?? error.code }) : undefined}
      onSubmit={run}
    >
      <DialogField label={t('suggest.wish')} hint={t('suggest.wishHint')} error={over > 0 ? t('suggest.wishOver', { count: over }) : undefined}>
        {(control) => <textarea {...control} rows={4} value={text} onChange={(e) => setText(e.target.value)} />}
      </DialogField>
    </DialogFrame>
  );
}

export function AskSuggestion(props: AskSuggestionProps) {
  const { t } = useTranslation('f17');
  const [open, setOpen] = useState(false);
  const empty = !props.board.cards.some((c) => c.card.state === 'backlog');
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button type="button" className="sh-btn" disabled={props.disabled || empty}>
          {t('suggest.open')}
        </button>
      </Dialog.Trigger>
      {open && <AskDialog {...props} onDone={() => setOpen(false)} />}
    </Dialog.Root>
  );
}
