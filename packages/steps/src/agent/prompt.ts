// Message đầu của bước (F06 R1) và `systemAppend` cố định theo vai trò + profile (F06 R13).
// Phase 1: chưa có khối memory, khối feedback (F06 §4 "Theo phase").
import type { ToolProfile } from '@aidev/contracts';

/**
 * Chỉ dẫn cố định theo profile: KHÔNG chứa memory, feedback, thời gian, id, đường dẫn — để phần đầu prompt giống hệt
 * nhau giữa các bước / session có cùng vai trò + profile (dùng chung prompt cache, AC-06-23).
 */
const PROFILE_APPEND: Readonly<Record<ToolProfile, string>> = {
  'read-only': 'You are running inside aidev. You may read files with the tools provided but you must not modify anything.',
  'workspace-write': 'You are running inside aidev. Work only inside the current working directory.',
  chat: 'You are a helpful assistant inside aidev. You can only read project files with the tools provided; you cannot modify files. If the user asks for changes, explain them and suggest running a workflow.',
  none: 'You are a helpful assistant inside aidev. You have no access to files.',
};

export function systemAppendFor(role: string, profile: ToolProfile): string {
  return `${PROFILE_APPEND[profile]}\nRole: ${role}.`;
}

export interface FirstMessageParts {
  /** Ghi chú khi resume (02 §2.5 `note`). */
  resumeNote?: string | null;
  prompt: string;
}

/** [ghi chú resume nếu có] + [prompt đã render] (F06 R1; khối memory / feedback có từ Phase 2). */
export function firstMessage(p: FirstMessageParts): string {
  const parts: string[] = [];
  if (p.resumeNote) parts.push(`<resume_note>\n${p.resumeNote}\n</resume_note>`);
  parts.push(p.prompt);
  return parts.join('\n\n');
}
