// Gửi tin chat (`input.submit`) và giữ tin đó để hội thoại hiện ngay (F04 R4b). `ready`: việc phải xong trước khi engine nhận
// tin (đổi agent, R6). Lỗi ở bước nào cũng bỏ tin khỏi hội thoại, ném lại cho ô nhập trả nội dung về.
import { type Attachment, type Id, plainMessage, type SessionDetail } from '@aidev/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { sessionKey } from '../header/useSessionDetail.ts';
import type { Outgoing } from '../transcript/outgoing.ts';
import { sentRef } from './useChatAttachments.ts';

export function useOutgoing(sessionId: Id, ready: () => Promise<void>) {
  const engine = useEngine();
  const qc = useQueryClient();
  const [outgoing, setOutgoing] = useState<Outgoing | null>(null);
  const count = useRef(0);
  /** Tin là hàm: phải đọc engine mới ghép xong ("Soạn thẻ", R11). Tin gõ thường không bao giờ thành tin "Soạn thẻ" (AC-04-17). */
  const send = async (message: string | (() => Promise<string>), attachments: readonly Attachment[] = []): Promise<void> => {
    const text = typeof message === 'string' ? plainMessage(message) : await message();
    const n = ++count.current;
    setOutgoing({ n, text, attachments: attachments.map(sentRef), sentAt: Date.now(), sending: true });
    try {
      await ready();
      const { session } = await engine.call('input.submit', { sessionId, text, ...(attachments.length > 0 && { attachments: attachments.map((a) => a.id) }) });
      // Không đợi push mới rời "rảnh"; push có thể đã tới trước câu trả lời này → giữ bản mới hơn.
      qc.setQueryData<SessionDetail>(sessionKey(sessionId), (cur) => (cur && cur.updatedAt >= session.updatedAt ? cur : session));
      setOutgoing((o) => (o?.n === n ? { ...o, sending: false } : o));
    } catch (err) {
      setOutgoing((o) => (o?.n === n ? null : o));
      throw err;
    }
  };
  return { outgoing, send };
}
