// Mã lỗi và `id` trả ra ngoài của các query memory (F15 R57, INV-12): `memory.tryRetrieve` và màn Memory dùng chung.
import { ApiFailure, apiError, type ApiErrorCode, redactSecrets } from '@aidev/contracts';

export const fail = (code: ApiErrorCode, reason: string, message: string) => new ApiFailure(apiError(code, message, { reason }));

/** `id` do người viết đặt: trông như khoá thì che (như `formatIssue`). Mục đó vẫn hiện trong danh sách nhưng không mở được. */
export const publicId = (id: string): string => redactSecrets(id).slice(0, 200);
