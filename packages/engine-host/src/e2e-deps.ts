// Tuỳ chọn engine CHỈ cho bản đóng gói E2E (T-06-41, README Phase 1 §8 Q6): Playwright đưa kịch bản provider giả
// (`aidev/fake-script@1`, như `aidev-cli --fake-script`) và đường dẫn `gh` giả (plan F10 Q8, không mạng) qua env của
// process engine. Chỉ `utility.ts` gọi, sau điều kiện `__AIDEV_E2E__`: bản phát hành gấp điều kiện thành `false` và
// esbuild bỏ cả file này (test bundle-release của apps/desktop kiểm tên biến không có trong engine.mjs phát hành).
import fs from 'node:fs';
import path from 'node:path';
import type { AgentEvent, AgentRunInput, Db } from '@aidev/contracts';
import { type FakeScriptSpec, fakeScriptRunner, parseFakeScript, runningAgentStep } from './fake-script.ts';

/** Đường dẫn tuyệt đối file YAML kịch bản provider giả. */
export const E2E_FAKE_SCRIPT_ENV = 'AIDEV_E2E_FAKE_SCRIPT';
/** Đường dẫn tuyệt đối của `gh` giả (`.cmd` trên Windows), thay cho `gh` tìm theo PATH. */
export const E2E_GH_ENV = 'AIDEV_E2E_GH';

export interface E2eOverrides {
  fakeScript?: FakeScriptSpec;
  ghPath?: string;
}

function absoluteFile(name: string, value: string): string {
  if (!path.isAbsolute(value)) throw new Error(`${name}: cần đường dẫn tuyệt đối`);
  if (!fs.statSync(value, { throwIfNoEntry: false })?.isFile()) throw new Error(`${name}: không thấy file`);
  return value;
}

/** Đọc hai biến E2E; vắng / rỗng → bỏ qua. Sai (tương đối, thiếu file, YAML lỗi) → ném để engine báo `fatal` ngay. */
export function e2eOverrides(env: NodeJS.ProcessEnv): E2eOverrides {
  const out: E2eOverrides = {};
  const script = env[E2E_FAKE_SCRIPT_ENV];
  if (script) out.fakeScript = parseFakeScript(fs.readFileSync(absoluteFile(E2E_FAKE_SCRIPT_ENV, script), 'utf8'));
  const gh = env[E2E_GH_ENV];
  if (gh) out.ghPath = absoluteFile(E2E_GH_ENV, gh);
  return out;
}

export interface E2eDeps {
  /** Hàm kịch bản cho `createProviders({fakeScript})`: bước / attempt lấy từ DB của engine đang chạy. */
  fakeScript?: (input: AgentRunInput) => { kind: 'event'; event: AgentEvent }[];
  ghPath?: string;
}

/** {@link e2eOverrides} nối vào engine: `db()` trả DB của engine (null khi engine chưa khởi động xong). */
export function e2eDeps(env: NodeJS.ProcessEnv, db: () => Db | null): E2eDeps {
  const o = e2eOverrides(env);
  const out: E2eDeps = {};
  if (o.fakeScript) out.fakeScript = fakeScriptRunner(o.fakeScript, (cwd) => { const d = db(); return d ? runningAgentStep(d, cwd) : null; });
  if (o.ghPath) out.ghPath = o.ghPath;
  return out;
}
