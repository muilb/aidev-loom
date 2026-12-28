// Đổi agent của chat (F04 R6, `chat.setAgent`). Engine kiểm agent mới trước khi lưu, có thể mất vài giây; lượt mở trong lúc
// đó chạy bằng agent cũ. Hook này cho màn biết đang đổi sang agent nào và cho chỗ mở lượt (gửi tin, tiếp tục chat) đợi đổi
// xong qua `settled`. Chọn liên tiếp → đổi lần lượt, lần chọn sau cùng có hiệu lực.
import { ApiFailure, type AgentChoice, type ApiError, type Id, type ResolveSkipReason } from '@aidev/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { sessionKey } from '../header/useSessionDetail.ts';

export type AgentSwitchStatus =
  | { kind: 'idle' }
  | { kind: 'switching'; to: AgentChoice }
  | { kind: 'changed' }
  /** `reason`: lý do engine từ chối agent đó; vắng = lỗi khác. */
  | { kind: 'failed'; error: ApiError; reason: ResolveSkipReason | undefined };

export interface AgentSwitch {
  status: AgentSwitchStatus;
  /** Các agent engine đã từ chối từ lúc mở màn. */
  refused: readonly { ref: AgentChoice; reason: ResolveSkipReason }[];
  change(to: AgentChoice): void;
  /** Đợi lần đổi đang chạy (nếu có) xong; ném lỗi của nó khi không đổi được. */
  settled(): Promise<void>;
}

const refusalOf = (error: ApiError): ResolveSkipReason | undefined => Object.values(error.agentErrors ?? {}).flat()[0]?.reason;

export function useAgentSwitch(sessionId: Id): AgentSwitch {
  const engine = useEngine();
  const qc = useQueryClient();
  const [status, setStatus] = useState<AgentSwitchStatus>({ kind: 'idle' });
  const [refused, setRefused] = useState<AgentSwitch['refused']>([]);
  /** Lần đổi sau cùng còn dở; trả lỗi thay vì ném, vì có thể không ai đợi nó. */
  const last = useRef<Promise<ApiError | null> | null>(null);

  const attempt = async (to: AgentChoice): Promise<ApiError | null> => {
    try {
      const out = await engine.call('chat.setAgent', { sessionId, provider: to.provider, model: to.model });
      qc.setQueryData(sessionKey(sessionId), out.session);
      return null;
    } catch (err) {
      const error = toApiError(err);
      const reason = refusalOf(error);
      if (reason) setRefused((prev) => [...prev, { ref: to, reason }]);
      return error;
    }
  };

  const change = (to: AgentChoice): void => {
    const previous = last.current;
    const run = async (): Promise<ApiError | null> => {
      await previous;
      const error = await attempt(to);
      if (last.current === job) {
        last.current = null;
        setStatus(error ? { kind: 'failed', error, reason: refusalOf(error) } : { kind: 'changed' });
      }
      return error;
    };
    const job = run();
    last.current = job;
    setStatus({ kind: 'switching', to });
  };

  const settled = async (): Promise<void> => {
    let error: ApiError | null = null;
    // Trong lúc đợi người dùng có thể chọn agent khác: chỉ kết quả của lần sau cùng là đáng kể.
    while (last.current !== null) error = await last.current;
    if (error) throw new ApiFailure(error);
  };

  return { status, refused, change, settled };
}
