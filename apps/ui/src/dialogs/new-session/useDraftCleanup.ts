// Nội dung đang nhập không còn ai giữ (đóng hộp thoại, mở lại với nội dung khác, tạo nền xong) thì bỏ các bản nháp đính kèm của nó (F18 R18).
import { useEffect, useRef } from 'react';
import { discardAttachments, type AttachmentItem } from '../../components/attachments/index.ts';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { clearUnsent, type Draft } from './draft.ts';

/** `held` được gọi sau mỗi lần vẽ, nên thấy cả nội dung cất trong ref ở cùng lần bấm. */
export function useDraftCleanup(held: () => readonly Draft[]): void {
  const engine = useEngine();
  const before = useRef<readonly Draft[]>([]);
  useEffect(() => {
    const now = held();
    for (const draft of before.current) {
      if (now.includes(draft)) continue;
      discardAttachments(engine, (draft.get('attachments') as readonly AttachmentItem[] | undefined) ?? []);
      clearUnsent(engine, draft);
    }
    before.current = now;
  });
}
