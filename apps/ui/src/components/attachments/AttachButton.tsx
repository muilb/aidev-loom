// Nút "Đính kèm": mở hộp chọn file của hệ điều hành, dùng được bằng bàn phím (F18 R1).
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { IconButton } from '../IconButton.tsx';

export function AttachButton({ onFiles, disabled = false }: { onFiles(files: File[]): void; disabled?: boolean }) {
  const { t } = useTranslation('f18');
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <IconButton icon="clip" label={t('attach')} disabled={disabled} onClick={() => input.current?.click()} />
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          // Chọn lại đúng file vừa bỏ ra thì vẫn phải có `change`.
          e.target.value = '';
          onFiles(files);
        }}
      />
    </>
  );
}
