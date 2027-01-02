// Nội dung của một đính kèm để xem: bản nháp hoặc đính kèm đã gửi. Không giữ lâu trong bộ nhớ, vì một ảnh có thể nặng vài MB.
import type { Attachment, Id } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useEngine } from '../../engine/EngineProvider.tsx';

/** CSP của app chỉ cho ảnh `data:`. */
const dataUrl = (blob: Blob): Promise<string> =>
  new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result));
    reader.onerror = () => fail(reader.error ?? new Error('read'));
    reader.readAsDataURL(blob);
  });

type Content = { attachment: Attachment } & ({ kind: 'text'; text: string } | { kind: 'image'; src: string });

export function useAttachmentContent(id: Id, enabled = true) {
  const engine = useEngine();
  return useQuery({
    queryKey: ['attachment', id],
    queryFn: async (): Promise<Content> => {
      const got = await engine.call('attachment.get', { id });
      return got.kind === 'text' ? got : { kind: got.kind, attachment: got.attachment, src: await dataUrl(new Blob([got.data], { type: got.attachment.mediaType })) };
    },
    gcTime: 0,
    enabled,
  });
}
