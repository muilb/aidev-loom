// Lời và đường dẫn của finding trước khi ra khỏi engine: che như mọi chữ khác đi ra màn hình.
import { redactSecrets } from '@aidev/contracts';

const FILE_MAX = 1024;
const MESSAGE_MAX = 4000;

/** Chữ thay vào có thể dài hơn chữ gốc, nên cắt lại theo trần của khung nhìn. */
export const shown = (f: { file: string | null; message: string }): { file: string | null; message: string } => ({
  file: f.file === null ? null : redactSecrets(f.file).slice(0, FILE_MAX),
  message: redactSecrets(f.message).slice(0, MESSAGE_MAX),
});
