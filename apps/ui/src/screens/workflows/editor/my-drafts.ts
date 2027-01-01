// Bản nháp của workflow "của tôi" (F05 R8; T-05-28), ở kho bản nháp của cửa sổ: đổi workflow hay đổi màn không mất, và main hỏi trước khi
// đóng cửa sổ như mọi bản nháp khác (F12 R25). Khoá theo `id` của dòng trong danh sách, không theo `id` đang gõ trong YAML.
import type { ApiOutput } from '@aidev/contracts';
import { useMemo, useSyncExternalStore } from 'react';
import { useDraftStore, type DraftStore } from '../../../shell/drafts.ts';
import { readField, type WorkflowText } from './yaml-text.ts';
import type { FromChat } from '../ai-kit/kit-saved.ts';

/** File prompt đang có trên đĩa, mở vào bản nháp khi bản đã lưu chưa dùng nó (T-05-38). `text`, `hash`, `usedBy`: lúc mở. */
export interface OpenedPrompt extends ApiOutput<'workflow.promptFile'> {
  path: string;
}

export interface MyDraft extends WorkflowText {
  /** `hash` của bản trên đĩa mà bản nháp này sửa từ đó; null = chưa lưu lần nào. */
  hash: string | null;
  /** `fileKey` của các prompt người dùng đã gõ vào ở bản nháp này (T-05-30): bỏ chữ của chúng thì phải hỏi. */
  touched?: readonly string[] | undefined;
  opened?: readonly OpenedPrompt[] | undefined;
  /** `fileKey` của các prompt chép từ project khi nhân bản. */
  copied?: readonly string[] | undefined;
  /** Phần của `copied` mà người dùng chưa mở xem. */
  unread?: readonly string[] | undefined;
  /**
   * Bản mà nháp này sửa hay chép từ đó đã được người dùng xác nhận chưa (INV-21). Nhớ ở đây vì file có thể đổi hay mất trong lúc sửa. Vắng =
   * chưa biết, lúc Lưu hỏi engine.
   */
  base?: 'confirmed' | 'unconfirmed' | undefined;
  /** Bản do AI soạn trong chat: lưu xong thì báo cho danh sách của kit ở chat đó (F05 R14). */
  fromChat?: FromChat | undefined;
}

const PREFIX = 'workflows/mine';
export const myDraftKey = (id: string): string => `${PREFIX}/${id}`;

/** Mọi bản nháp, theo thứ tự tạo. */
export const myDrafts = (store: DraftStore): { id: string; draft: MyDraft }[] =>
  store.keys(PREFIX).map((key) => ({ id: key.slice(PREFIX.length + 1), draft: store.get(key) as MyDraft }));

export interface MyDraftRow {
  /** Khoá của dòng. */
  id: string;
  /** `id` và tiêu đề đang gõ. */
  typedId: string;
  title: string;
}

export function useMyDraftRows(): MyDraftRow[] {
  const store = useDraftStore();
  const rows = useSyncExternalStore(store.subscribe, () =>
    JSON.stringify(myDrafts(store).map(({ id, draft }): MyDraftRow => {
      const typedId = readField(draft.yaml, 'id') ?? id;
      return { id, typedId, title: readField(draft.yaml, 'title') ?? typedId };
    })),
  );
  return useMemo(() => JSON.parse(rows) as MyDraftRow[], [rows]);
}
