// Slash command, skill và CLAUDE.md của repo ở bước `agent` (F06 R2b, ADR-004 §5; T-06-27). Bước chỉ kiểm với plugin snapshot
// của session và viết lại prompt; lõi mở thư mục cho lượt, provider nạp plugin.
import { type AgentStep, slashCommandOf } from '@aidev/contracts';
import type { AgentTurnRequest, SessionPlugin, StepContext } from '@aidev/kernel';
import { type FirstMessageParts, firstMessage } from './prompt.ts';

/**
 * Lệnh trong prompt của bước, hay undefined. Xét chữ GỐC (`raw`) bằng cùng một hàm với lúc tin cậy và lúc tạo session: chữ do template
 * thay vào hay người dùng gõ không bao giờ thành lệnh. Tên có template (chỉ built-in tới được đây, F12 R2d) lấy từ chữ đã thay.
 */
function commandOf(raw: string | undefined, prompt: string): string | undefined {
  const call = raw === undefined ? null : slashCommandOf(raw);
  return (call?.dynamic ? slashCommandOf(prompt) : call)?.token;
}

/** Message không gọi lệnh: có dòng trống đứng trước thì Claude Code không coi `/…` ở đầu là lệnh. */
const plain = (prompt: string): string => (prompt.startsWith('/') ? `\n${prompt}` : prompt);

type Fields = Pick<AgentTurnRequest, 'prompt' | 'userText' | 'slashCommand' | 'skills' | 'projectInstructions'>;

/**
 * Message đầu của bước (F06 R1). Slash command phải đứng đầu message thì Claude Code mới nhận, nên các khối khác (feedback,
 * yêu cầu sửa, ghi chú) đứng SAU lệnh và thành phần cuối của `$ARGUMENTS`.
 */
function stepMessage(parts: FirstMessageParts, typed: string | undefined, plugin: SessionPlugin | null): Pick<Fields, 'prompt' | 'userText' | 'slashCommand'> | { error: string } {
  if (typed === undefined) return { prompt: firstMessage(parts) };
  const text = parts.prompt.trimStart();
  if (!plugin) return { error: `lệnh /${typed} không có: commit cấu hình của session không có .claude/commands` };
  const command = typed.startsWith(`${plugin.name}:`) ? typed.slice(plugin.name.length + 1) : typed;
  if (!plugin.commands.includes(command)) return { error: `lệnh /${command} không có trong plugin snapshot của session (${list(plugin.commands)})` };
  const line = `/${plugin.name}:${command}${text.slice(typed.length + 1)}`;
  const rest = firstMessage({ ...parts, prompt: '' }).trimEnd();
  return { prompt: rest ? `${line}\n\n${rest}` : line, slashCommand: command, userText: `${text}\n→ ${line}` };
}

const list = (names: readonly string[]): string => (names.length ? `có: ${names.slice(0, 20).join(', ')}${names.length > 20 ? ', …' : ''}` : 'không có mục nào');

/** Phần của yêu cầu lượt lấy từ `prompt`, `skills`, `project_instructions`; `parts` null = lượt tin nhắn người dùng (chat). */
export async function pluginRequest(
  ctx: Pick<StepContext, 'agents' | 'step' | 'promptText'>, cfg: AgentStep['with'], parts: FirstMessageParts | null, prompt: string,
): Promise<Fields | { error: string }> {
  const skills = cfg.skills ?? 'off';
  const command = parts === null ? undefined : commandOf((ctx.step.with as { prompt?: string }).prompt ?? ctx.promptText, parts.prompt);
  let plugin: SessionPlugin | null = null;
  if (command !== undefined || skills !== 'off' || cfg.project_instructions) {
    try {
      plugin = (await ctx.agents.plugin?.(command)) ?? null;
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }
  const missing = typeof skills === 'string' ? [] : skills.filter((s) => !plugin?.skills.includes(s));
  if (missing.length) return { error: `skill ${missing.join(', ')} không có trong plugin snapshot của session (${list(plugin?.skills ?? [])})` };
  const message = parts === null ? { prompt } : stepMessage(parts, command, plugin);
  if ('error' in message) return message;
  // Chat không nạp plugin nên không gọi được lệnh của repo: tin nhắn gửi đúng chữ đã gõ.
  if (command === undefined && (ctx.step.loop !== 'input' || skills !== 'off')) message.prompt = plain(message.prompt);
  return { ...message, ...(skills !== 'off' ? { skills } : {}), ...(cfg.project_instructions ? { projectInstructions: true } : {}) };
}
