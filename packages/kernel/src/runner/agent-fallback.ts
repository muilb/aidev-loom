// Dự phòng lúc chạy (02 §7.2 `onUnavailable: next`, F06 R5b; T-06-57): agent của vai trò hết hạn mức hoặc model không dùng được →
// mục kế tiếp trong chuỗi ĐÃ SNAPSHOT, thoả lại các điều kiện lúc chọn agent. Event `agent_fallback` là nơi duy nhất lưu lần
// chuyển: mọi bước sau của vai trò đó trong session dùng agent mới, kể cả sau khi engine mở lại. Tham số `role` ở file này là KHOÁ trong
// `snapshot.agents`: tên vai trò, hoặc `<bước>#<thứ tự>` của reviewer trong bước `review` (T-07-05), khi đó chỉ reviewer đó đổi agent.
import {
  AGENT_ROLES, REVIEWER_KEY, pinConfigSha, type AgentChoice, type AgentRole, type Db, type DomainEventPayloads, type RoleAssignment,
} from '@aidev/contracts';
import type { KernelServices } from '../services.ts';
import { pinOf } from '../session/pr-start.ts';
import { requireSessionRow } from '../session/repo.ts';
import type { KernelRuntime } from '../session/runtime.ts';
import type { ResolvedRole, Snapshot } from './snapshot.ts';
import { chatState, readStepRun } from './step-runs.ts';

type Fallback = DomainEventPayloads['agent_fallback'];
export type FallbackReason = 'quota' | 'model_unavailable';

/** Các lần chuyển agent của một vai trò (không tính reviewer của bước `review`) hoặc của một reviewer, cũ trước. */
function fallbacks(db: Db, sessionId: string, role: string): Fallback[] {
  return db
    .prepare("SELECT payload_json AS p FROM events WHERE session_id = ? AND type = 'agent_fallback' ORDER BY id")
    .all<{ p: string }>(sessionId)
    .map((r) => JSON.parse(r.p) as Fallback)
    .filter((f) => (f.reviewer ?? f.role) === role);
}

/** Agent mà vai trò đã chuyển sang (lần cuối); chưa chuyển → null. */
export function switchedAgent(db: Db, sessionId: string, role: string): AgentChoice | null {
  return fallbacks(db, sessionId, role).at(-1)?.to ?? null;
}

/** Agent của lượt: chat đã đổi bằng `chat.setAgent` → agent đó; vai trò đã chuyển dự phòng → agent mới; không thì theo snapshot. */
export function turnAgent(d: Pick<FallbackDeps, 'snapshot' | 'services' | 'sessionId'> & { stepRun: { id: string } }, role: string, loop: boolean): AgentChoice | null {
  if (loop) {
    const chosen = chatState(readStepRun(d.services.db, d.stepRun.id)).agent;
    if (chosen) return chosen;
  }
  const r = d.snapshot.agents[role];
  return r ? (switchedAgent(d.services.db, d.sessionId, role) ?? { provider: r.ref.provider, model: r.ref.model }) : null;
}

/** Mọi agent vai trò đã dùng trong session: agent của snapshot, rồi các lần chuyển. */
function usedAgents(db: Db, sessionId: string, role: string, r: ResolvedRole): AgentChoice[] {
  return [{ provider: r.ref.provider, model: r.ref.model }, ...fallbacks(db, sessionId, role).map((f) => f.to)];
}

/** Cùng provider và cùng model. */
export const sameAgent = (a: AgentChoice, b: AgentChoice): boolean => a.provider === b.provider && a.model === b.model;

/** Hai agent vi phạm `diversity` (02 §7.2): cùng `family`, hoặc cùng provider khi `provider`. */
export function diversityConflict(
  mode: RoleAssignment['diversity'], a: { provider: string; family: string }, b: { provider: string; family: string },
): boolean {
  if (mode === 'none') return false;
  return mode === 'provider' ? a.provider === b.provider : a.family === b.family;
}

export interface FallbackDeps {
  services: KernelServices;
  rt: Pick<KernelRuntime, 'agents' | 'providers' | 'onError'>;
  snapshot: Pick<Snapshot, 'agents' | 'roles' | 'team'>;
  sessionId: string;
  signal: AbortSignal;
}

function baseOf(d: FallbackDeps, key: string): AgentRole | null {
  const role = d.snapshot.agents[key]?.role ?? key;
  return AGENT_ROLES.find((r) => r === role) ?? d.snapshot.roles.find((r) => r.id === role)?.base ?? null;
}

/** Bước `review` của một khoá reviewer; khoá là tên vai trò → null. Chiều ngược của `reviewerKey`, nơi duy nhất tách khoá này. */
export const reviewStepOf = (key: string): string | null => (REVIEWER_KEY.test(key) ? key.slice(0, key.lastIndexOf('#')) : null);

/** Hai khoá là hai reviewer của cùng một bước `review`. */
const peers = (a: string, b: string): boolean => a !== b && reviewStepOf(a) !== null && reviewStepOf(a) === reviewStepOf(b);

/**
 * Mục này có giữ được `diversity` của session không. Reviewer: khác MỌI agent mà các vai trò implementer đã dùng (cả agent trước khi
 * chuyển, vì nó có thể đã viết một phần code), và khác model với agent hiện tại của reviewer khác trong cùng bước `review`, ở mọi mức.
 * Implementer: khác agent hiện tại của mọi reviewer. Không biết `family` → coi như vi phạm.
 */
async function keepsDiversity(d: FallbackDeps, role: string, to: AgentChoice): Promise<boolean> {
  const { db } = d.services;
  const base = baseOf(d, role);
  if (base !== 'reviewer' && base !== 'implementer') return true;
  const family = async (a: AgentChoice): Promise<string | undefined> => (await d.rt.providers.findModel(a.provider, a.model))?.family;
  const toFamily = await family(to);
  for (const [other, r] of Object.entries(d.snapshot.agents)) {
    if (peers(role, other)) {
      if (sameAgent(to, usedAgents(db, d.sessionId, other, r).at(-1) as AgentChoice)) return false;
      continue;
    }
    if (baseOf(d, other) !== (base === 'reviewer' ? 'implementer' : 'reviewer')) continue;
    const mode = (base === 'reviewer' ? d.snapshot.agents[role] : r)?.diversity ?? 'model';
    if (mode === 'none') continue;
    const used = usedAgents(db, d.sessionId, other, r);
    for (const a of base === 'reviewer' ? used : used.slice(-1)) {
      const f = await family(a);
      if (toFamily === undefined || f === undefined) return false;
      if (diversityConflict(mode, { provider: to.provider, family: toFamily }, { provider: a.provider, family: f })) return false;
    }
  }
  return true;
}

/** Các mục còn lại của chuỗi: đứng sau mục đã chuyển sang lần cuối, bỏ mục trùng agent đã dùng (chỉ đi tới, không quay lại). */
async function remaining(d: FallbackDeps, r: ResolvedRole, used: readonly AgentChoice[]): Promise<AgentChoice[]> {
  const ids = await Promise.all(r.rest.map(async (a): Promise<AgentChoice> => ({ provider: a.provider, model: (await d.rt.providers.findModel(a.provider, a.model))?.id ?? a.model })));
  // `used[0]` là agent của snapshot, đứng trước `rest`; các lần chuyển sau đó đi theo thứ tự của chuỗi.
  let at = 0;
  for (const u of used.slice(1)) at = ids.findIndex((a, i) => i >= at && sameAgent(a, u)) + 1 || at;
  return ids.slice(at).filter((a) => !used.some((u) => sameAgent(u, a)));
}

/**
 * Chuyển vai trò sang mục kế tiếp dùng được và ghi `agent_fallback`. Không bật `next`, hết chuỗi, hoặc không mục nào thoả điều kiện
 * → null: bước `failed` như khi không có dự phòng. Đăng nhập, model, năng lực, phạm vi đọc và ràng buộc nhóm do `resolveAgent`
 * kiểm lại từng mục; `diversity` và ràng buộc provider lúc tạo session lấy theo snapshot. `images`: lượt có ảnh → mục khai không nhận
 * ảnh bị bỏ qua và ghi vào event; không rõ có nhận không thì vẫn dùng (F18 R11).
 * Chỉ còn những mục như vậy → `no_image`, để bước báo đúng lý do.
 */
export async function switchAgent(d: FallbackDeps, role: string, reason: FallbackReason, images = false): Promise<AgentChoice | 'no_image' | null> {
  const r = d.snapshot.agents[role];
  if (r?.onUnavailable !== 'next') return null;
  const { db, events } = d.services;
  const name = r.role ?? role;
  const used = usedAgents(db, d.sessionId, role, r);
  const from = used.at(-1) as AgentChoice;
  const row = requireSessionRow(db, d.sessionId);
  const pin = pinOf(row);
  const at = pin === null ? {} : { configAt: pinConfigSha(pin), fromPr: pin.fromPr !== undefined };
  const allowed = d.snapshot.team?.restrict.providers;
  const skipped: NonNullable<Fallback['skipped']> = [];
  try {
    for (const next of await remaining(d, r, used)) {
      if (allowed && !allowed.includes(next.provider)) continue;
      const res = await d.rt.agents.resolve(name, { projectId: row.projectId, ...at, spec: next });
      if (!res.ok) continue;
      const to: AgentChoice = { provider: res.ref.provider, model: res.ref.model };
      if (!(await keepsDiversity(d, role, to))) continue;
      if (images && (await d.rt.providers.findModel(to.provider, to.model))?.capabilities.image === false) {
        skipped.push({ agent: to, reason: 'no_image' });
        continue;
      }
      if (d.signal.aborted) return null;
      events.transact((emit) =>
        emit({
          type: 'agent_fallback',
          actor: 'system',
          sessionId: d.sessionId,
          payload: { role: name, from, to, reason, ...(skipped.length > 0 ? { skipped } : {}), ...(r.role === undefined ? {} : { reviewer: role }) },
        }),
      );
      return to;
    }
  } catch (err) {
    // Không kiểm lại được điều kiện (vd. vai trò của project vừa đổi) → không chuyển.
    d.rt.onError?.(err);
    return null;
  }
  return skipped.length > 0 ? 'no_image' : null;
}

/** `switchAgent` lần lượt: hai reviewer chạy cùng lúc (T-07-21) cùng hết hạn mức thì lần sau thấy lựa chọn của lần trước. */
export function oneSwitchAtATime(d: FallbackDeps): (role: string, reason: FallbackReason, images?: boolean) => ReturnType<typeof switchAgent> {
  let last: Promise<unknown> = Promise.resolve();
  return (role, reason, images) => {
    const mine = last.then(() => switchAgent(d, role, reason, images));
    last = mine.catch(() => undefined);
    return mine;
  };
}
