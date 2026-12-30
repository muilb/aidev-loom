// Dán và kéo thả file vào một ô nhập (F18 R1). Thả ra ngoài ô thì không có gì xảy ra.
import { useEffect, useState, type ClipboardEvent, type DragEvent } from 'react';
import type { Attachments } from './useAttachments.ts';
import { hasFiles, readDrop, readPaste } from './transfer.ts';

export interface FileInput {
  /** Đang kéo file trên cửa sổ: ô nhập sáng lên. */
  dragging: boolean;
  /** Ảnh đi cùng chữ vừa dán, chờ người dùng bấm "Đính kèm cả ảnh". */
  extra: readonly File[];
  attachExtra(): void;
  /** Gắn vào khung bao ô nhập. */
  bind: { onPaste(e: ClipboardEvent): void; onDragOver(e: DragEvent): void; onDrop(e: DragEvent): void };
}

/** Kéo file trên cửa sổ, ở bất kỳ đâu. Chặn việc mặc định của trình duyệt để thả ra ngoài ô không mở file. */
function useDragging(): [boolean, (v: boolean) => void] {
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const over = (e: globalThis.DragEvent) => {
      if (!hasFiles(e.dataTransfer) || e.defaultPrevented) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
    };
    const enter = (e: globalThis.DragEvent) => hasFiles(e.dataTransfer) && setDragging(true);
    // `relatedTarget` trống = con trỏ rời hẳn cửa sổ, không phải đi từ phần tử này sang phần tử khác.
    const leave = (e: globalThis.DragEvent) => e.relatedTarget === null && setDragging(false);
    const drop = (e: globalThis.DragEvent) => {
      if (hasFiles(e.dataTransfer)) e.preventDefault();
      setDragging(false);
    };
    window.addEventListener('dragover', over);
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, []);
  return [dragging, setDragging];
}

export function useFileInput({ add }: Pick<Attachments, 'add'>, enabled = true): FileInput {
  const [dragging, setDragging] = useDragging();
  const [extra, setExtra] = useState<readonly File[]>([]);
  return {
    dragging: enabled && dragging,
    extra,
    attachExtra() {
      add(extra);
      setExtra([]);
    },
    bind: {
      onPaste(e) {
        if (!enabled) return;
        const pasted = readPaste(e.clipboardData);
        setExtra(pasted.extra);
        if (pasted.files.length === 0) return;
        e.preventDefault();
        add(pasted.files);
      },
      onDragOver(e) {
        if (!enabled || !hasFiles(e.dataTransfer)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      },
      onDrop(e) {
        if (!enabled || !hasFiles(e.dataTransfer)) return;
        e.preventDefault();
        setDragging(false);
        add(readDrop(e.dataTransfer));
      },
    },
  };
}
