// File đổi ngoài màn soạn trong lúc đang mở (F05 R10, AC-05-13; T-05-31). Chưa sửa gì thì `useWorkflowDraft` đã hiện bản mới, ở đây chỉ báo.
// Đang sửa dở thì phải hỏi. Mọi lựa chọn áp cho đúng bản trên đĩa đang hiện, nên file đổi thêm lần nữa thì lại hỏi theo bản mới nhất.
import { useEffect, useRef, useState } from 'react';
import { useDraftStore } from '../../../../shell/drafts.ts';
import { myDraftKey, type MyDraft } from '../my-drafts.ts';
import { promptFiles } from '../prompt-files.ts';
import type { SaveWorkflow } from '../useSaveWorkflow.ts';
import type { WorkflowDraftState } from '../useWorkflowDraft.ts';
import { fileKey } from '../yaml-text.ts';

export interface DiskChange {
  /** Phải hỏi: hai bản để so sánh. */
  versions: { mine: MyDraft; disk: MyDraft } | null;
  /** `reloaded`: đã tự nạp bản mới; `loaded`, `kept`: kết quả của lựa chọn. */
  notice: 'reloaded' | 'loaded' | 'kept' | null;
  load(): void;
  keep(): void;
}

/**
 * Bản đang sửa, tính là sửa từ `disk`. File prompt mà nó trỏ tới nhưng chưa có chữ thì lấy của bản trên đĩa. Chỉ còn là "đã xác nhận" khi mọi
 * chữ đều từ bản đã xác nhận: bản trên đĩa có tin cậy hay không cũng không nói gì về chữ đang giữ (INV-21).
 */
export function basedOn(mine: MyDraft, disk: MyDraft): MyDraft {
  const absent = new Set(promptFiles(mine, disk).filter((f) => f.text === null).map((f) => f.key));
  const taken = disk.prompts.filter((p) => absent.has(fileKey(p.path)));
  return { ...mine, hash: disk.hash, prompts: [...mine.prompts, ...taken], base: mine.base === 'confirmed' && taken.length === 0 ? 'confirmed' : 'unconfirmed' };
}

export function useDiskChange(state: WorkflowDraftState, save: SaveWorkflow): DiskChange {
  const store = useDraftStore();
  const { id, text, disk, dirty, diskChanged } = state;
  const hash = disk?.hash ?? null;
  const [notice, setNotice] = useState<DiskChange['notice']>(null);
  const last = useRef({ hash, dirty });
  useEffect(() => {
    const before = last.current;
    last.current = { hash, dirty };
    // Vừa lưu xong thì lần trước còn đang sửa: không phải file đổi từ ngoài.
    if (!before.dirty && !dirty && before.hash !== null && hash !== null && before.hash !== hash) setNotice('reloaded');
    else if (before.dirty !== dirty) setNotice((n) => ((n === 'kept') === dirty ? n : null));
  }, [hash, dirty]);

  // Đang lưu: bản trên đĩa có thể đã là bản vừa gửi, trong khi bản nháp chưa kịp nhận mã mới.
  const versions = diskChanged && !save.saving && text !== null && disk !== null ? { mine: text, disk } : null;
  return {
    versions,
    notice: versions === null && disk !== null ? notice : null,
    load() {
      save.clear();
      state.reset();
      setNotice('loaded');
    },
    keep() {
      const now = store.get(myDraftKey(id)) as MyDraft | undefined;
      if (now === undefined || disk === null) return;
      save.clear();
      store.set(myDraftKey(id), basedOn(now, disk));
      setNotice('kept');
    },
  };
}
