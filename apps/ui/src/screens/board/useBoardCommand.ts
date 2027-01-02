// Lệnh ghi của bảng (F17 §6; T-17-21, T-17-23): xong hay bị từ chối đều đọc lại bảng và thẻ, vì chúng có thể vừa đổi ở nơi khác (R28).
import type { ApiError, ApiInput, ApiOutput } from '@aidev/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { refreshBoard } from './useBoard.ts';

type CommandName =
  | 'board.card.save' | 'board.sprint.open' | 'board.sprint.close'
  | 'board.card.start' | 'board.card.release' | 'board.card.setPrLink' | 'board.card.review' | 'board.card.comment' | 'board.card.accept'
  | 'board.pause' | 'board.resume' | 'board.stopAll';

const KNOWN = ['card_changed', 'card_claimed', 'claim_expired', 'transition_not_allowed', 'station_offline', 'sprint_already_open', 'sprint_cards', 'not_implemented', 'fix_running', 'pr_unreadable', 'agent_unavailable'] as const;

/** Câu cho lý do bị từ chối của một lệnh ghi. */
export function refusedText(t: TFunction<'f17'>, { reason, code }: Pick<ApiError, 'reason' | 'code'>): string {
  const known = KNOWN.find((r) => r === reason);
  return known ? t(`refused.${known}`) : t('refused.other', { code: reason ?? code });
}

/** `projectId` vắng = lệnh cho cả máy, không riêng project nào. */
export function useBoardCommand<K extends CommandName>(name: K, projectId: string | undefined, onDone?: (sent: ApiInput<K>, result: ApiOutput<K>) => void) {
  const { t } = useTranslation('f17');
  const engine = useEngine();
  const qc = useQueryClient();
  // Bấm nhanh hai lần thì lần hai tới trước khi màn vẽ lại, nên `isPending` chưa kịp khoá nút.
  const sending = useRef(false);
  const command = useMutation<ApiOutput<K>, unknown, ApiInput<K>>({
    mutationFn: (input) => engine.call(name, input),
    // Ở đây chứ không ở `run`: vẫn chạy khi khung thẻ đã đóng giữa chừng.
    onSuccess: (result, sent) => onDone?.(sent, result),
    onSettled: () => {
      sending.current = false;
      return refreshBoard(qc, projectId);
    },
  });
  const run = (input: ApiInput<K>) => {
    if (sending.current) return;
    sending.current = true;
    command.mutate(input);
  };
  const refused = command.isError ? toApiError(command.error) : null;
  return { run, pending: command.isPending, error: refused ? refusedText(t, refused) : undefined };
}
