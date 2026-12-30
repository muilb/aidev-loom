// Đính kèm của tin đang soạn trong chat (F18 R3, R7, R10, R11, R16). Phần nhận file và các ô: `components/attachments`.
import type { AgentChoice, Attachment, AttachmentRef, ProviderStatus, SessionDetail } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { readyOnes, refusesImages, useAttachments, useFileInput } from '../../../components/attachments/index.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';

const NO_PROVIDERS: readonly ProviderStatus[] = [];

/** Tin vừa gửi hiện ngay trong hội thoại, trước khi engine trả mục thật. */
export const sentRef = ({ id, name, bytes, kind }: Attachment): AttachmentRef => ({ id, name, bytes, kind, state: 'kept' });

/** `agent`: agent sẽ trả lời tin này. Chat không tự chuyển agent nên chỉ có một hãng nhận. */
export function useChatAttachments(session: SessionDetail, agent: AgentChoice | null) {
  const engine = useEngine();
  const sessionImages = session.attachments?.filter((a) => a.kind === 'image').length ?? 0;
  const attachments = useAttachments('message', { sessionImages });
  const input = useFileInput(attachments);
  const providers = useQuery({ queryKey: ['providers.status', {}], queryFn: () => engine.call('providers.status', {}), enabled: attachments.items.length > 0 }).data?.items ?? NO_PROVIDERS;
  const noImages = agent !== null && readyOnes(attachments.items).some((a) => a.kind === 'image') && refusesImages(agent, providers);
  return {
    attachments,
    input,
    providers,
    receivers: agent ? [agent] : [],
    /** Model không nhận ảnh, mà tin có ảnh: khoá nút Gửi và nêu tên model. */
    refusedBy: noImages ? agent.model : null,
    canSend: !noImages && (attachments.state === 'empty' || attachments.state === 'ready'),
    tokensLeft: session.budget.tokens === null ? undefined : Math.max(0, session.budget.tokens - session.usage.tokens),
  };
}
export type ChatAttachments = ReturnType<typeof useChatAttachments>;
