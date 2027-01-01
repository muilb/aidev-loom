// Danh sách có ô chọn, khung chi tiết và "Nhờ AI gom nhóm" (F15 R38, §5): cho tab Ghi nhớ tạm và màn Đóng sprint.
import type { MemoryNote } from '@aidev/contracts';
import { useEffect, useRef, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { GroupAsk, GroupList } from './GroupNotes.tsx';
import { choose, mergedNotes, mergeInto, mergeTargets, review, unmerge, type Pick, type PickNote } from './lesson-pick.ts';
import { NoteDetail } from './NoteDetail.tsx';
import type { NoteEditing } from './NoteForm.tsx';
import { NoteList } from './NoteList.tsx';
import { useFocusPane } from './useFocus.ts';
import type { useNoteGroups } from './useNoteGroups.ts';

/** Khung bên phải đang hiện các gợi ý gom nhóm thay vì một ghi nhớ. */
const GROUPS = 'groups';
type SetPick = Dispatch<SetStateAction<Pick | null>>;

/** Ghi nhớ tải thêm hay vừa có sau lúc mở màn: lấy bản đầu tiên thấy được làm mốc. */
export function useSeen(notes: readonly MemoryNote[] | undefined, setPick: SetPick) {
  useEffect(() => {
    setPick((old) => {
      const fresh = old ? (notes ?? []).filter((n) => !old.seen.has(n.id)) : [];
      return old && fresh.length > 0 ? { ...old, seen: new Map([...old.seen, ...fresh.map((n) => [n.id, n.rev] as const)]) } : old;
    });
  }, [notes, setPick]);
}

export interface ChoosePanesProps {
  notes: readonly PickNote[];
  pick: Pick;
  setPick: SetPick;
  openId: string | null;
  onOpen(id: string | null): void;
  editing: NoteEditing | undefined;
  ai: ReturnType<typeof useNoteGroups>;
  /** Nút riêng của nơi gọi. `done`: ghi nhớ vừa mất khỏi danh sách, đóng khung chi tiết. */
  actions?: (item: PickNote, done: () => void) => ReactNode;
  /** Dưới danh sách: nút tải thêm. */
  more?: ReactNode;
}

export function ChoosePanes({ notes, pick, setPick, openId, onOpen, editing, ai, actions, more }: ChoosePanesProps) {
  const { t } = useTranslation('f15');
  const box = useRef<HTMLDivElement>(null);
  const item = notes.find((n) => n.note.id === openId);
  const focusDetail = useFocusPane(box, openId === GROUPS ? GROUPS : item ? item.note.id : null);
  const open = (id: string | null) => (onOpen(id), focusDetail(id ?? undefined));
  return (
    <div ref={box} className="nt-panes">
      <div>
        <NoteList notes={notes} openId={openId} onOpen={onOpen} pick={pick} onChoose={(id, on) => setPick(choose(pick, id, on))} />
        {more}
        <GroupAsk api={ai.api} notes={ai.sendable} found={ai.groups.length} gone={ai.gone} onShow={() => open(GROUPS)} />
      </div>
      {openId === GROUPS && ai.groups.length > 0 ? (
        <GroupList {...ai} notes={notes} onAccept={ai.accept} onUndo={(g) => ai.undo(g).then(() => focusDetail())} onSkip={(g) => (ai.skip(g), focusDetail())} />
      ) : item ? (
        <NoteDetail
          item={item}
          editing={item.note.state === 'open' ? editing : undefined}
          actions={actions?.(item, () => open(null))}
          pick={pick} merged={mergedNotes(pick, notes, item.note.id)} targets={mergeTargets(pick, notes, item.note.id)}
          onUnmerge={(id) => setPick(unmerge(pick, id))} onReviewed={(n) => setPick(review(pick, n))}
          onMerge={(to) => (setPick(mergeInto(pick, notes, item.note.id, to)), open(to))}
        />
      ) : <p className="nt-detail sh-hint" tabIndex={-1}>{t('notes.pick')}</p>}
    </div>
  );
}
