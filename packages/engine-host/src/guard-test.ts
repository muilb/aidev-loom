// `guard.test` ("Thử guard", F12 R17, AC-12-12; T-12-26): chạy chuỗi kiểm tra 02 §7.3 cho một lần gọi tool mẫu, không cần
// session, không ghi event. Dùng đúng hàm của lõi (`createToolGuard`, `createSessionGuards`) và host thật, nên env
// allowlist, timeout, kill cây và quy tắc "mọi lỗi = deny" (INV-14) giống lúc chạy session. Đặt ở engine-host vì lõi đã
// export đủ hàm (plan F12 dự kiến `dryRunToolGuard` trong lõi).
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ApiFailure, type ApiParsedInput, apiError, type GuardTestOutput } from '@aidev/contracts';
import { createSessionGuards, createToolGuard, currentReadScope, type GuardTrust, type KernelRouter, type KernelRuntime, type SnapshotGuard } from '@aidev/kernel';
import { createSettingsStore } from '@aidev/service-settings';
import { enabledAppGuards } from './guards.ts';

/** Nguồn guard và tập đang tin cậy của project (`sessionConfigWiring`). */
export interface GuardTestSource {
  /** Guard sẽ vào snapshot nếu tạo session bây giờ; file ràng buộc sai → ném. */
  guards(projectId: string): Promise<readonly SnapshotGuard[]>;
  trust: GuardTrust;
}

type GuardTestRuntime = Pick<KernelRuntime, 'home' | 'projects' | 'readScope' | 'guardHost' | 'shellInspector' | 'guardScripts' | 'onError'>;

/** Nơi chạy thử: thư mục đứng vai worktree, phạm vi đọc và guard áp cho nó. */
interface Target {
  projectId: string;
  cwd: string;
  projectPath: string;
  readScope: 'worktree' | 'unrestricted';
  readAllow: readonly string[];
  guards: readonly SnapshotGuard[];
  trust?: GuardTrust | undefined;
}

type Layer = GuardTestOutput['layers'][number];
const STATIC_LAYERS = ['profile', 'sensitive', 'read_scope'] as const;
/** Tầng của contract cho `rule` của lõi; `parse` / `shell` chặn sau bước profile, trước khi so xong danh sách nhạy cảm. */
const DENY_AT: Readonly<Record<string, number>> = { profile: 0, sensitive: 1, parse: 1, shell: 1, readScope: 2 };
/** Trần `layers` của contract trừ ba tầng tĩnh. */
const GUARDS_TESTABLE = 61;
const REASON_MAX = 1_000;
/** Provider thật duy nhất hỏi guard từng lần gọi tool (02 §7.3): guard phân nhánh theo `provider` chạy như lúc thật. */
const PROVIDER = 'claude';

const tenth = (ms: number): number => Math.round(ms * 10) / 10;
const since = (t: number): number => tenth(performance.now() - t);
const skipped = (layer: Layer['layer'], reason?: string): Layer => ({ layer, decision: 'skipped', ms: 0, ...(reason ? { reason } : {}) });
const denied = (layer: Layer['layer'], reason: string, ms: number): Layer => ({ layer, decision: 'deny', reason: reason.slice(0, REASON_MAX), ms });

function realDir(dir: string): string {
  try {
    return fs.realpathSync.native(dir);
  } catch {
    return dir;
  }
}

/** Ba tầng tĩnh chạy một lượt trong lõi: thời gian tính cho tầng ra quyết định, tầng trước đó ghi 0. */
async function staticLayers(rt: GuardTestRuntime, t: Target, call: { tool: string; input: unknown }): Promise<{ layers: Layer[]; paths: readonly string[] | null }> {
  let paths: readonly string[] = [];
  const started = performance.now();
  const v = await createToolGuard({
    profile: 'workspace-write', worktree: t.cwd, readScope: t.readScope, readAllow: t.readAllow, aidevHome: rt.home,
    ...(rt.guardHost ? { host: rt.guardHost } : {}), ...(rt.shellInspector ? { shell: rt.shellInspector } : {}),
    scripts: (_call, resolved) => {
      paths = resolved;
      return Promise.resolve({ decision: 'pass' });
    },
  })(call);
  const ms = since(started);
  if (v.decision === 'pass') {
    return { layers: STATIC_LAYERS.map((layer) => ({ layer, decision: 'allow', ms: layer === 'read_scope' ? ms : 0 })), paths };
  }
  const at = DENY_AT[v.rule] ?? 1;
  const layers = STATIC_LAYERS.map((layer, i): Layer =>
    i < at ? { layer, decision: 'allow', ms: 0 } : i === at ? denied(layer, v.reason, ms) : skipped(layer));
  return { layers, paths: null };
}

/**
 * Hỏi một guard. Mỗi guard một phiên riêng của host: đo được từng guard, và lệnh chưa tin cậy chỉ chặn ở đúng guard đó
 * (INV-21). `ms` không gồm lúc khởi động process `persistent` (session thật mở trước lượt agent).
 */
async function guardLayer(rt: GuardTestRuntime, t: Target, g: SnapshotGuard, call: { tool: string; input: unknown }, paths: readonly string[]): Promise<Layer> {
  const layer = `guard:${g.name}` as const;
  const one = createSessionGuards({
    sessionId: `guard-test-${randomUUID()}`, projectId: t.projectId, snapshotHash: '', guards: [g],
    host: rt.guardScripts, trust: t.trust, cwd: t.cwd, projectPath: t.projectPath, onError: rt.onError,
  });
  try {
    const untrusted = await one.prepare();
    if (untrusted) return denied(layer, 'lệnh của guard trong .aidev/guards.yaml chưa được tin cậy, guard không chạy', 0);
    const started = performance.now();
    const r = await one.ask({ provider: PROVIDER, ...call, paths, readScope: t.readScope });
    const ms = since(started);
    return r.decision === 'pass' ? { layer, decision: 'allow', ms } : denied(layer, r.reason, ms);
  } finally {
    one.close();
  }
}

/** Quyết định và thời gian từng tầng, dừng ở deny đầu tiên: tầng sau là `skipped`, guard sau không khởi động. */
export async function dryRunToolGuard(rt: GuardTestRuntime, t: Target, call: { tool: string; input: unknown }): Promise<GuardTestOutput> {
  if (t.guards.length > GUARDS_TESTABLE) {
    throw new ApiFailure(apiError('unsupported', `Có ${t.guards.length} guard, chỉ thử được ${GUARDS_TESTABLE}`, { reason: 'too_many_guards' }));
  }
  const { layers, paths } = await staticLayers(rt, t, call);
  let open = paths !== null;
  for (const g of t.guards) {
    const only = g.match?.tools;
    if (!open) layers.push(skipped(`guard:${g.name}`));
    else if (only?.length && !only.includes(call.tool)) layers.push(skipped(`guard:${g.name}`, `guard không áp cho tool ${call.tool}`));
    else {
      const l = await guardLayer(rt, t, g, call, paths ?? []);
      layers.push(l);
      open = l.decision === 'allow';
    }
  }
  return { layers, totalMs: tenth(layers.reduce((n, l) => n + l.ms, 0)) };
}

export function registerGuardTestHandler(router: KernelRouter, rt: GuardTestRuntime, source: GuardTestSource | undefined): void {
  const settings = createSettingsStore(router.services);
  const targetOf = async ({ projectId }: ApiParsedInput<'guard.test'>): Promise<Target> => {
    if (projectId === undefined) {
      // Không project: chỉ tầng cấp app, "worktree" là thư mục trống riêng của engine (đường dẫn tương đối nằm trong đó).
      const dir = path.join(rt.home, 'empty');
      fs.mkdirSync(dir, { recursive: true });
      const { guards } = settings.get().security;
      return { projectId: '', cwd: realDir(dir), projectPath: '', ...(await currentReadScope(rt, null)), guards: enabledAppGuards(guards) };
    }
    const p = rt.projects.get(projectId);
    if (!p) throw new ApiFailure(apiError('not_found', 'Không có project', { reason: 'project_not_found' }));
    if (!source) throw new ApiFailure(apiError('unsupported', 'Engine chưa nối git', { reason: 'not_configured' }));
    return {
      projectId, cwd: realDir(p.path), projectPath: p.path, ...(await currentReadScope(rt, projectId)),
      guards: await source.guards(projectId), trust: source.trust,
    };
  };
  router.handle('guard.test', async (req) => dryRunToolGuard(rt, await targetOf(req), { tool: req.tool, input: req.input }));
}
