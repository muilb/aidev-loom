// Ghi nhớ của lần chạy này có được app tự gửi lên trạm không (F15 R37; T-17-100): xét đúng những gì đã vào prompt và ghi lại ngay lúc chạy, vì
// session có thể được gắn vào thẻ sau khi bước đã chạy. Phần về session (có từ thẻ không, có phải session sửa không) do bên gửi xét.
import { type AgentStep, deepStrings, stepTakesNotes, templatePaths } from '@aidev/contracts';
import type { StepContext } from '@aidev/kernel';
import type { FirstMessageParts } from './prompt.ts';
import type { Summary } from './summary.ts';

type With = AgentStep['with'];
/** `ok`, hoặc tên thứ đầu tiên làm ghi nhớ phải ở lại máy. */
export type NotesAutoSend = string;

/**
 * Khoá nào của bước `agent` không đưa gì ngoài đề bài vào prompt. Khoá mới phải thêm vào bảng thì mới biên dịch được, và khoá không có trong
 * bảng (workflow của bản app khác) tính là không tự gửi.
 */
const KEYS: { readonly [K in keyof Required<With>]: (v: With[K]) => boolean } = {
  role: () => true, prompt: () => true, prompt_file: () => true, agent: () => true, effort: () => true, max_turns: () => true, output_schema: () => true, notes: () => true,
  // Nội dung tóm tắt xét riêng, theo dữ liệu thật của lần chạy.
  summary: () => true,
  profile: (v) => v === 'none',
  memory: (v) => v === 'off',
  changes: (v) => v === 'off',
  continue_session: (v) => v === false,
  skills: (v) => v === 'off',
  project_instructions: (v) => v === false,
};
/** Phần nào của message đầu có mặt mà vẫn tự gửi được. `summary` xét ở `summaryClean`. */
const PARTS: { readonly [K in keyof Required<FirstMessageParts>]: boolean } = {
  prompt: true, nothingToReview: true, summary: true,
  memoryBlock: false, handoff: false, feedback: false, humanFeedback: false, resumeNote: false, unfinished: false, open: false, changes: false,
};

const ROOTS: ReadonlySet<string> = new Set(['params', 'session', 'project', 'app']);
/** Chữ thay vào template chỉ được là đề bài, tham số và trạng thái bước; mọi output của bước khác đều không. */
const plainTag = (path: string): boolean => ROOTS.has(path.split('.')[0] ?? '') || /^steps\.[^.]+\.status$/.test(path);

const present = (v: unknown): boolean => v !== null && v !== undefined && !(Array.isArray(v) && v.length === 0);

export interface PromptSeen {
  /** `with` của bước, trước khi thay template. */
  raw: unknown;
  /** Nội dung gốc của `prompt_file`. */
  promptText?: string | undefined;
  config: With;
  parts: FirstMessageParts;
  /** Tóm tắt không có finding và lời người duyệt; không có tóm tắt cũng là `true`. */
  summaryClean: boolean;
  attachments: boolean;
  slashCommand: boolean;
}

export function notesAutoSend(p: PromptSeen): NotesAutoSend {
  const known = KEYS as Record<string, ((v: unknown) => boolean) | undefined>;
  // Phải khai `memory: off`: vắng thì theo mặc định của project.
  const set = Object.entries({ memory: undefined, ...p.config }).filter(([k, v]) => v !== undefined || k === 'memory');
  const key = set.find(([k, v]) => !(Object.hasOwn(KEYS, k) && known[k]?.(v)))?.[0];
  if (key !== undefined) return key;
  const part = Object.entries(p.parts).find(([k, v]) => present(v) && !(Object.hasOwn(PARTS, k) && PARTS[k as keyof typeof PARTS]))?.[0];
  if (part !== undefined) return part;
  if (!p.summaryClean) return 'summary';
  if (p.attachments) return 'attachments';
  if (p.slashCommand) return 'command';
  // Quét cả `with`, không chỉ `prompt`: chữ trong `output_schema` cũng tới AI.
  const tags = [...deepStrings(p.raw).map((s) => s.text), p.promptText ?? ''].map(templatePaths);
  return tags.every(({ paths, bad }) => bad.length === 0 && paths.every(plainTag)) ? 'ok' : 'output';
}

/** Khoá ghi vào output của bước có trả ghi nhớ; bước khác → không có gì. */
export function autoSendField(
  ctx: StepContext<With>, parts: FirstMessageParts | null, summary: Summary | null, slashCommand: boolean,
): { notesAutoSend?: NotesAutoSend; notesSawLessons?: true } {
  if (!stepTakesNotes(ctx.config)) return {};
  if (parts === null || ctx.step.loop === 'input') return { notesAutoSend: 'loop' };
  return { ...(summary?.lessons ? { notesSawLessons: true } : {}), notesAutoSend: notesAutoSend({ raw: ctx.step.with, promptText: ctx.promptText, config: ctx.config, parts, summaryClean: summary?.clean ?? true, attachments: ctx.attachments !== undefined, slashCommand }) };
}
