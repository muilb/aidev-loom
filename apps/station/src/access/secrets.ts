// Mã mời và khoá máy (plan F17 §7). DB chỉ giữ bản băm: cả hai là chuỗi ngẫu nhiên từ 128 bit trở lên nên SHA-256 là đủ.
import { createHash, randomBytes } from 'node:crypto';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 26 ký tự, mỗi ký tự 5 bit ngẫu nhiên (`InviteCodeSchema`). */
export const newInviteCode = (): string => Array.from(randomBytes(26), (byte) => CROCKFORD[byte & 31]).join('');
/** Dạng `DeviceKeySchema`: tiền tố cố định để bộ che secret nhận ra ở bất kỳ đâu. */
export const newDeviceKey = (): string => `aidst_${randomBytes(32).toString('hex')}`;
export const hashSecret = (secret: string): string => createHash('sha256').update(secret).digest('hex');
