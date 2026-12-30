// Đọc file từ clipboard và kéo thả (F18 R1).
export interface Pasted {
  /** File đính kèm ngay. */
  files: File[];
  /** Ảnh đi cùng chữ (chép từ Excel, Word): chữ được dán như thường, ảnh chỉ đính kèm khi người dùng bấm. */
  extra: File[];
}

export function readPaste(data: DataTransfer): Pasted {
  const files = [...data.files];
  return data.getData('text/plain').trim() === '' ? { files, extra: [] } : { files: [], extra: files.filter((f) => f.type.startsWith('image/')) };
}

export const hasFiles = (data: DataTransfer | null): boolean => data?.types.includes('Files') ?? false;

/** Thư mục cũng tới dưới dạng `File` rỗng, nên phải hỏi riêng. */
export function readDrop(data: DataTransfer): { file: File; folder: boolean }[] {
  return [...data.items].flatMap((item) => {
    const file = item.kind === 'file' ? item.getAsFile() : null;
    return file ? [{ file, folder: item.webkitGetAsEntry?.()?.isDirectory ?? false }] : [];
  });
}
