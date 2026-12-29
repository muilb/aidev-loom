// Lệnh mở và đóng sprint (F17 R8; T-17-21): xong hay bị từ chối đều đọc lại bảng, vì sprint hoặc thẻ có thể vừa đổi ở nơi khác.
import type { ApiInput, ApiOutput } from '@aidev/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';

export function useSprintCommand<K extends 'board.sprint.open' | 'board.sprint.close'>(name: K, projectId: string, onDone: () => void) {
  const { t } = useTranslation('f17');
  const engine = useEngine();
  const qc = useQueryClient();
  const command = useMutation<ApiOutput<K>, unknown, ApiInput<K>>({
    mutationFn: (input) => engine.call(name, input),
    onSuccess: onDone,
    onSettled: () => qc.invalidateQueries({ queryKey: ['board.get', { projectId }] }),
  });
  const refused = command.isError ? toApiError(command.error) : null;
  const known = { sprint_already_open: t('sprint.alreadyOpen'), sprint_cards: t('sprint.cardsChanged') } as Record<string, string>;
  const code = refused?.reason ?? refused?.code ?? '';
  return { run: command.mutate, pending: command.isPending, error: refused ? (known[code] ?? t('sprint.failed', { code })) : undefined };
}
