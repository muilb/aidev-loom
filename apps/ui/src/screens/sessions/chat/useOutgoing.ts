// Gửi tin chat (`input.submit`) và giữ tin đó để hội thoại hiện ngay (F04 R4b). `ready`: việc phải xong trước khi engine nhận
// tin (đổi agent, R6). Lỗi ở bước nào cũng bỏ tin khỏi hội thoại, ném lại cho ô nhập trả nội dung về.
import type { Id, SessionDetail } from '@aidev/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { sessionKey } from '../header/useSessionDetail.ts';
import type { Outgoing } from '../transcript/outgoing.ts';

export function useOutgoing(sessionId: Id, ready: () => Promise<void>) {
  const engine = useEngine();
  const qc = useQueryClient();
  const [outgoing, setOutgoing] = useState<Outgoing | null>(null);
  const count = useRef(0);
  const send = async (text: string): Promise<void> => {
    const n = ++count.current;
    setOutgoing({ n, text, sentAt: Date.now(), sending: true });
    try {
      await ready();
      const { session } = await engine.call('input.submit', { sessionId, text });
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
