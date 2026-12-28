// Biến env mà adapter luôn đặt cho mọi process Claude Code (lượt agent, chat, danh sách model).
import type { Options } from '@anthropic-ai/claude-agent-sdk';

export const CLAUDE_FIXED_ENV: Readonly<Record<string, string>> = {
  // Prompt gửi nguyên chữ: `@đường-dẫn` là chữ, CLI không tự đính kèm file; agent cần nội dung thì đọc bằng tool Read (F04 R4).
  // Biến chưa có trong tài liệu SDK: nâng SDK phải chạy lại `test/prompt-text.test.ts` (chạy bản CLI ghim).
  CLAUDE_CODE_DISABLE_FILE_MENTIONS: '1',
};

/** Bỏ mọi khoá trùng tên, kể cả khác hoa thường (env Windows không phân biệt), rồi đặt giá trị của adapter. */
export function withFixedEnv(env: NonNullable<Options['env']>): NonNullable<Options['env']> {
  const rest = Object.entries(env).filter(([k]) => !Object.hasOwn(CLAUDE_FIXED_ENV, k.toUpperCase()));
  return { ...Object.fromEntries(rest), ...CLAUDE_FIXED_ENV };
}
