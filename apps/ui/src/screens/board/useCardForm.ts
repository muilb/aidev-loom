// Bản nháp và lệnh lưu của form thẻ (F17 R28; T-17-20). Nháp nằm ở kho của cửa sổ nên đóng khung hay đổi màn không mất chữ.
import type { ApiInput, BoardSnapshot, Card, CardDraft } from '@aidev/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { useDraft } from '../../shell/drafts.ts';
import { changedFields, checkCard, clashes, editCard, formGaps, formOf, keepMine, mergeForm, requestLength, type CardEdits, type CardField, type CardForm } from './card-form.ts';

const NO_EDITS: CardEdits = {};
export const cardDraftKey = (projectId: string, cardId: string | null) => `board/${projectId}/${cardId ?? 'new'}`;

export function useCardForm(projectId: string, card: Card | null, board: BoardSnapshot, onSaved: (cardId: string, sent: CardDraft) => void) {
  const engine = useEngine();
  const qc = useQueryClient();
  const stored = useDraft<CardEdits>(cardDraftKey(projectId, card?.id ?? null), NO_EDITS);
  const save = useMutation({
    mutationFn: (input: ApiInput<'board.card.save'>) => engine.call('board.card.save', input),
    // Cả khi bị từ chối: đọc bản mới để đặt cạnh chữ đang viết.
    onSettled: () => qc.invalidateQueries({ queryKey: ['board.get', { projectId }] }),
  });
  const now = formOf(card);
  const edits = stored.value;
  const form = mergeForm(edits, now);
  const { draft, invalid } = checkCard(form);
  const clash = clashes(edits, now);
  const change = (next: (e: CardEdits) => CardEdits) => {
    if (!save.isPending) save.reset();
    stored.set(next);
  };
  return {
    form, now, invalid, clash, save,
    changes: changedFields(edits, now).length,
    /** Trần chung chỉ có với thẻ dùng agent. */
    length: form.mode === 'agent' ? requestLength(card, draft) : null,
    gaps: card === null || card.state === 'backlog' ? formGaps(card, draft, board.sprints.some((s) => s.state === 'open')) : [],
    edit: <K extends CardField>(key: K, value: CardForm[K]) => change((e) => editCard(e, key, value, now)),
    keepMine: (key: CardField) => change((e) => keepMine(e, key, now)),
    undo: () => change(() => NO_EDITS),
    submit() {
      if (save.isPending || invalid.size > 0 || clash.length > 0) return;
      const input = card === null ? { projectId, draft } : { projectId, cardId: card.id, expectedRev: card.rev, draft };
      save.mutateAsync(input).then(
        ({ id }) => {
          stored.saved(edits);
          onSaved(id, draft);
        },
        () => undefined,
      );
    },
  };
}
export type CardFormState = ReturnType<typeof useCardForm>;
