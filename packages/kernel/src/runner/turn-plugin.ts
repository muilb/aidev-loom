// Plugin của một lượt agent (F06 R2b, ADR-004; T-06-27): lõi mở snapshot plugin của session qua port `openPlugin` ngay trước
// lượt. Chỉ mở thư mục khi bước gọi slash command hoặc bật `skills`; không mở được thì lượt không chạy (không chạy thiếu,
// không đọc `.claude/` của working tree).
import type { AgentRunInput, AgentSkills } from '@aidev/contracts';
import type { KernelRuntime } from '../session/runtime.ts';
import type { Snapshot } from './snapshot.ts';
import type { AgentTurnRequest, SessionPlugin } from './step-type.ts';

export interface TurnPlugin {
  /** Thư mục plugin mà lượt được đọc (guard, rule deny); vắng = lượt không nạp plugin. */
  dir?: string;
  /** Lượt có tool `Skill`; tên skill do provider lọc theo `input.skills`. */
  skills?: boolean;
  /** Phần thêm vào `AgentRunInput`. */
  input: Pick<AgentRunInput, 'plugin' | 'skills' | 'systemAppend'>;
}

type PluginRequest = Pick<AgentTurnRequest, 'slashCommand' | 'skills' | 'projectInstructions' | 'systemAppend'>;
type Refused = { refused: 'internal' | 'model_unavailable'; message: string };

/** Plugin của session cho lượt gọi `command` (vắng = lượt không gọi lệnh, thư mục không có file lệnh nào): null = commit cấu hình không có gì để chép. Có mà không mở được / sai nội dung → ném. */
export async function sessionPlugin(rt: Pick<KernelRuntime, 'openPlugin'>, snapshot: Pick<Snapshot, 'slots'>, command?: string): Promise<SessionPlugin | null> {
  const slot = snapshot.slots.plugin ?? null;
  if (slot === null) return null;
  const p = await rt.openPlugin?.(slot, command);
  if (!p) throw new Error('plugin snapshot của session không mở được hoặc sai nội dung (tạo session mới để dựng lại)');
  return p;
}

/**
 * Thêm file hướng dẫn của vai trò (F12 R6d) vào chỉ dẫn hệ thống: sau câu cố định của bước, trước CLAUDE.md. Nguyên văn, không thay chữ. Lấy
 * từ snapshot theo vai trò thật của lượt nên bước `agent`, từng reviewer và agent dự phòng nhận cùng nội dung; không đổi profile hay tool.
 */
export function withRoleInstructions<R extends Pick<AgentTurnRequest, 'role' | 'systemAppend'>>(snapshot: Pick<Snapshot, 'agents' | 'roleInstructions'>, req: R): R {
  const text = snapshot.roleInstructions[snapshot.agents[req.role]?.role ?? req.role];
  return text ? { ...req, systemAppend: [req.systemAppend, text].filter(Boolean).join('\n\n') } : req;
}

const skillsOn = (s: AgentSkills | undefined): s is 'all' | readonly string[] => s !== undefined && s !== 'off' && s.length > 0;

export async function turnPlugin(
  d: { rt: KernelRuntime; snapshot: Snapshot }, req: PluginRequest, providerId: string | undefined,
): Promise<TurnPlugin | Refused> {
  const skills = skillsOn(req.skills) ? req.skills : null;
  if (!req.slashCommand && !skills && !req.projectInstructions) return { input: {} };
  let p: SessionPlugin | null;
  try {
    p = await sessionPlugin(d.rt, d.snapshot, req.slashCommand);
  } catch (err) {
    return { refused: 'internal', message: err instanceof Error ? err.message : String(err) };
  }
  const instructions = req.projectInstructions ? p?.projectInstructions : null;
  const input: TurnPlugin['input'] = instructions
    ? { systemAppend: [req.systemAppend, `Project instructions (CLAUDE.md of this repository):\n${instructions}`].filter(Boolean).join('\n\n') }
    : {};
  // `all` của repo không có skill nào = không có gì để bật.
  if (!req.slashCommand && !(skills === 'all' ? p?.skills.length : skills)) return { input };
  if (!p) return { refused: 'internal', message: 'session không có plugin snapshot (commit cấu hình không có .claude/commands, .claude/skills)' };
  if (providerId !== undefined && d.rt.providers.get(providerId)?.manifest.capabilities.slashCommands === false) {
    return { refused: 'model_unavailable', message: `provider ${providerId} không chạy được slash command / skill của repo` };
  }
  return { dir: p.path, ...(skills ? { skills: true } : {}), input: { ...input, plugin: { path: p.path }, ...(skills ? { skills } : {}) } };
}
