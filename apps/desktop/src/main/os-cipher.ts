// Cách cất khoá theo hệ điều hành (T-13-30, ADR-049 quyết định 5, F13 R4b): khoá nhật ký và khoá trạm dùng chung một `Cipher`, chọn
// một lần ở `index.ts`. Trên Linux chỉ cất khi kho khoá của hệ điều hành giữ khoá; trường hợp khác là không có `safeStorage`.
// Không import electron (test chạy bằng Vitest).
import { type Cipher, NoSafeStorageError } from './audit-keys.ts';

/** Ba byte đầu của dữ liệu mã hoá bằng khoá nằm trong kho khoá. */
const KEPT_BY_STORE = Buffer.from('v11');
const keptByStore = (blob: Buffer): boolean => blob.subarray(0, KEPT_BY_STORE.length).equals(KEPT_BY_STORE);

function linuxCipher(real: Cipher): Cipher {
  async function encrypt(plain: string): Promise<Buffer> {
    const blob = await real.encryptStringAsync(plain);
    if (!keptByStore(blob)) throw new NoSafeStorageError();
    return blob;
  }
  /** Mã hoá thử một chuỗi vô hại, để biết kết quả trước khi đưa khoá thật vào. */
  const probe = async (): Promise<boolean> => (await real.isAsyncEncryptionAvailable()) && encrypt('aidev').then(() => true, () => false);
  /** Một kết quả cho cả lần chạy app: cài hoặc mở khoá kho xong thì mở lại app. */
  let available: Promise<boolean> | null = null;
  return {
    help: 'linux',
    isAsyncEncryptionAvailable: () => (available ??= probe()),
    encryptStringAsync: encrypt,
    async decryptStringAsync(blob) {
      const out = await real.decryptStringAsync(blob);
      return keptByStore(blob) ? out : { ...out, shouldReEncrypt: true };
    },
  };
}

export function osCipher(real: Cipher, platform: NodeJS.Platform): Cipher {
  return platform === 'linux' ? linuxCipher(real) : real;
}
