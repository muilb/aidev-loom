// Tên branch đọc từ repo hoặc từ `origin` (F12 R1, T-12-69).
import { BranchNameSchema } from '@aidev/contracts';
import { isBranchName } from '@aidev/service-config';

/**
 * Tên dùng được, hoặc null = coi như không có. Quá 255 ký tự thì git vẫn nhận nhưng API thì không: lưu vào là mọi lần đọc danh sách project
 * đều lỗi.
 */
export const usableBranch = (name: string | null): string | null => (name !== null && isBranchName(name) && BranchNameSchema.safeParse(name).success ? name : null);
