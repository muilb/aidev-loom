// Đính kèm của yêu cầu trong hộp thoại Session mới (F18 R3, R5, R10, R11, R20). Phần nhận file và các ô: `components/attachments`.
import { ATTACHMENT_FROM_PR, type ProviderStatus, type WorkflowPreview } from '@aidev/contracts';
import { useEffect } from 'react';
import { attachmentReceivers, copiedItem, imagesEstimate, readyOnes, useAttachments, useFileInput, withoutImages, type AttachmentItem, type Prefilled } from '../../components/attachments/index.ts';
import { useProviders } from '../../screens/settings/hooks.ts';
import type { Draft } from './draft.ts';
import type { AttachmentBlock } from './model.ts';

const NO_PROVIDERS: readonly ProviderStatus[] = [];

export interface RequestAttachmentsInput {
  draft: Draft;
  /** Có sẵn trong ô nhập: đính kèm của session chạy lại (R20), hay file app soạn. */
  copied: readonly Prefilled[];
  /** Workflow có nhận yêu cầu (R5). Không nhận thì các ô được giữ lại nhưng không hiện, không gửi. */
  accepts: boolean;
  isChat: boolean;
  preview: WorkflowPreview | undefined;
  /** Số ký tự của file chữ soạn từ PR (F10 R19): không phải file của người dùng nhưng tính vào tổng chữ. 0 = không bắt đầu từ PR. */
  prChars: number;
}

export function useRequestAttachments({ draft, copied, accepts, isChat, preview, prChars }: RequestAttachmentsInput) {
  const kept = draft.get('attachments') as readonly AttachmentItem[] | undefined;
  const attachments = useAttachments(isChat ? 'message' : 'request', { initial: kept ?? copied.map(copiedItem), ...(prChars > 0 && { extra: [{ kind: 'text', chars: prChars, origin: ATTACHMENT_FROM_PR }] }) });
  const { items, state } = attachments;
  useEffect(() => void draft.set('attachments', items), [draft, items]);
  const input = useFileInput(attachments, accepts);
  const providers = useProviders(accepts && items.length > 0).data?.items ?? NO_PROVIDERS;

  const agents = preview?.agents ?? [];
  const receivers = attachmentReceivers(agents, preview?.requestRoles);
  const ready = accepts ? readyOnes(items) : [];
  const noImages = ready.some((a) => a.kind === 'image') ? withoutImages(agents, providers, preview?.requestRoles) : null;
  const block: AttachmentBlock | null = !accepts ? null : state === 'working' ? 'attachmentsReading' : state === 'blocked' ? 'attachments' : noImages ? 'imageUnsupported' : null;
  return { attachments, input, accepts, providers, receivers, block, noImages, ids: ready.map((a) => a.id), tokens: imagesEstimate(ready, receivers, providers) };
}
export type RequestAttachments = ReturnType<typeof useRequestAttachments>;
