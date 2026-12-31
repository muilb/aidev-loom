// Đọc lần lượt các file của một ô nhập: vẽ lại nhiều ảnh lớn cùng lúc tốn rất nhiều bộ nhớ.
import type { Id, TextEncoding } from '@aidev/contracts';
import { useEffect, useRef } from 'react';
import { useEngine } from '../../engine/EngineProvider.tsx';
import type { EngineTransport } from '../../engine/transport.ts';
import type { AttachmentResult, AttachmentSource } from './items.ts';
import { AttachmentProblem, problemReason } from './problem.ts';
import { sendDraft } from './send.ts';

async function readSource(engine: EngineTransport, source: AttachmentSource, encoding?: TextEncoding): Promise<AttachmentResult> {
  if ('from' in source) {
    const [attachment] = (await engine.call('attachment.copy', { ids: [source.from.id] })).attachments;
    return attachment ? { status: 'ready', attachment } : { status: 'gone' };
  }
  if (source.folder) throw new AttachmentProblem('folder');
  return { status: 'ready', attachment: await sendDraft(engine, source.file, encoding) };
}

export function useReadQueue(onRead: (key: number, result: AttachmentResult) => void) {
  const engine = useEngine();
  /** Ô còn ở lại và lần đọc mới nhất của nó: kết quả của lần đọc cũ, hay của ô đã bỏ ra, thì bỏ. */
  const reading = useRef(new Map<number, number>());
  const turns = useRef(0);
  const queue = useRef(Promise.resolve());
  useEffect(() => {
    const left = reading.current;
    return () => left.clear();
  }, []);

  const discard = (id: Id) => void engine.call('attachment.remove', { id }).catch(() => undefined);
  return {
    discard,
    read(key: number, source: AttachmentSource, encoding?: TextEncoding) {
      const turn = ++turns.current;
      reading.current.set(key, turn);
      const current = () => reading.current.get(key) === turn;
      queue.current = queue.current.then(async () => {
        if (!current()) return;
        const result = await readSource(engine, source, encoding).catch((e: unknown): AttachmentResult => ({ status: 'failed', reason: problemReason(e) }));
        if (current()) onRead(key, result);
        else if (result.status === 'ready') discard(result.attachment.id);
      });
    },
    forget: (key: number) => void reading.current.delete(key),
    forgetAll: () => reading.current.clear(),
  };
}
