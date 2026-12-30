// Đính kèm của yêu cầu trong hộp thoại Session mới (F18 R3, R5, R10, R11, R20). Phần nhận file và các ô: `components/attachments`.
import type { AttachmentRef, ProviderStatus, WorkflowPreview } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { attachmentReceivers, copiedItem, imagesEstimate, readyOnes, useAttachments, useFileInput, withoutImages, type AttachmentItem } from '../../components/attachments/index.ts';
import { useEngine } from '../../engine/EngineProvider.tsx';
import type { Draft } from './draft.ts';
import { engineQuery } from './hooks.ts';
import type { AttachmentBlock } from './model.ts';

const NO_PROVIDERS: readonly ProviderStatus[] = [];

export interface RequestAttachmentsInput {
  draft: Draft;
  /** Đính kèm của session chạy lại: chép sẵn vào ô nhập (R20). */
  copied: readonly AttachmentRef[];
  /** Workflow có nhận yêu cầu (R5). Không nhận thì các ô được giữ lại nhưng không hiện, không gửi. */
  accepts: boolean;
  isChat: boolean;
  preview: WorkflowPreview | undefined;
}

export function useRequestAttachments({ draft, copied, accepts, isChat, preview }: RequestAttachmentsInput) {
  const kept = draft.get('attachments') as readonly AttachmentItem[] | undefined;
  const attachments = useAttachments(isChat ? 'message' : 'request', { initial: kept ?? copied.map((ref, i) => copiedItem(i + 1, ref)) });
  const { items, state } = attachments;
  useEffect(() => void draft.set('attachments', items), [draft, items]);
  const input = useFileInput(attachments, accepts);
  const statuses = useQuery({ ...engineQuery(useEngine(), 'providers.status', {}), enabled: accepts && items.length > 0 });
  const providers = statuses.data?.items ?? NO_PROVIDERS;

  const agents = preview?.agents ?? [];
  const receivers = attachmentReceivers(agents, preview?.requestRoles);
  const ready = accepts ? readyOnes(items) : [];
  const noImages = ready.some((a) => a.kind === 'image') ? withoutImages(agents, providers, preview?.requestRoles) : null;
  const block: AttachmentBlock | null = !accepts ? null : state === 'working' ? 'attachmentsReading' : state === 'blocked' ? 'attachments' : noImages ? 'imageUnsupported' : null;
  return { attachments, input, accepts, providers, receivers, block, noImages, ids: ready.map((a) => a.id), tokens: imagesEstimate(ready, receivers, providers) };
}
export type RequestAttachments = ReturnType<typeof useRequestAttachments>;
