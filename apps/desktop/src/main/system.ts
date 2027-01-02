// Hệ điều hành của máy, main hỏi một lần ở đây (01 §3.1, ADR-049); nơi khác trong main nhận từ file này.
import type { SystemName } from '../shared/ipc.ts';

export const PLATFORM: NodeJS.Platform = process.platform;

/** Tên gửi cho giao diện để chọn chữ (T-16-83). Hệ ngoài Linux dùng câu gốc, như bản Windows. */
export const systemName = (platform: NodeJS.Platform): SystemName => (platform === 'linux' ? 'linux' : 'windows');
