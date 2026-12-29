// Tuỳ chọn engine CHỈ cho bản đóng gói E2E (T-06-41, README Phase 1 §8 Q6): Playwright đưa kịch bản provider giả
// (`aidev/fake-script@1`, như `aidev-cli --fake-script`), đường dẫn `gh` giả (plan F10 Q8, không mạng) và gốc máy chủ Jev
// giả trên loopback (T-12-42: adapter Jev thật vẫn đọc khoá và gửi request, chỉ host đổi) qua env của process engine. Chỉ `utility.ts` gọi, sau điều kiện `__AIDEV_E2E__`: bản phát hành gấp điều kiện thành `false` và
// esbuild bỏ cả file này (test bundle-release của apps/desktop kiểm tên biến không có trong engine.mjs phát hành).
import fs from 'node:fs';
import path from 'node:path';
import type { AgentRunInput, Db } from '@aidev/contracts';
import type { JevOptions } from '@aidev/decision-jev';
import type { FakeStep } from '@aidev/provider-fake';
import { type FakeScriptSpec, fakeScriptRunner, parseFakeScript, runningAgentStep } from './fake-script.ts';

/** Đường dẫn tuyệt đối file YAML kịch bản provider giả. */
export const E2E_FAKE_SCRIPT_ENV = 'AIDEV_E2E_FAKE_SCRIPT';
/** Đường dẫn tuyệt đối của `gh` giả (`.cmd` trên Windows), thay cho `gh` tìm theo PATH. */
export const E2E_GH_ENV = 'AIDEV_E2E_GH';
/** Gốc `http://127.0.0.1:<cổng>` của máy chủ Jev giả: request của adapter Jev đổi sang đó, giữ path, header, body. */
export const E2E_JEV_URL_ENV = 'AIDEV_E2E_JEV_URL';

export interface E2eOverrides {
  fakeScript?: FakeScriptSpec;
  ghPath?: string;
  /** Gốc (origin) loopback của máy chủ Jev giả. */
  jevOrigin?: string;
}

/** `fetch` của adapter Jev (`JevOptions.fetch`). */
export type JevFetch = NonNullable<JevOptions['fetch']>;

function absoluteFile(name: string, value: string): string {
  if (!path.isAbsolute(value)) throw new Error(`${name}: cần đường dẫn tuyệt đối`);
  if (!fs.statSync(value, { throwIfNoEntry: false })?.isFile()) throw new Error(`${name}: không thấy file`);
  return value;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** Chỉ nhận `http://<loopback>:<cổng>` không path: khoá Jev đi kèm request, không được gửi ra host khác. */
function loopbackOrigin(value: string): string {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    throw new Error(`${E2E_JEV_URL_ENV}: không phải URL`);
  }
  const plain = u.pathname === '/' && u.search === '' && u.hash === '' && u.username === '' && u.password === '';
  if (u.protocol !== 'http:' || !LOOPBACK.has(u.hostname) || u.port === '' || !plain) throw new Error(`${E2E_JEV_URL_ENV}: chỉ nhận http://127.0.0.1:<cổng>`);
  return u.origin;
}

/** Đọc các biến E2E; vắng / rỗng → bỏ qua. Sai (tương đối, thiếu file, YAML lỗi) → ném để engine báo `fatal` ngay. */
export function e2eOverrides(env: NodeJS.ProcessEnv): E2eOverrides {
  const out: E2eOverrides = {};
  const script = env[E2E_FAKE_SCRIPT_ENV];
  if (script) out.fakeScript = parseFakeScript(fs.readFileSync(absoluteFile(E2E_FAKE_SCRIPT_ENV, script), 'utf8'));
  const gh = env[E2E_GH_ENV];
  if (gh) out.ghPath = absoluteFile(E2E_GH_ENV, gh);
  const jev = env[E2E_JEV_URL_ENV];
  if (jev) out.jevOrigin = loopbackOrigin(jev);
  return out;
}

/** `fetch` gửi request của adapter Jev tới `origin` (giữ path + query của URL profile, header, body, signal). */
export function jevFetchTo(origin: string): JevFetch {
  return (url, init) => {
    const u = new URL(url);
    return globalThis.fetch(`${origin}${u.pathname}${u.search}`, init);
  };
}

export interface E2eDeps {
  /** Hàm kịch bản cho `createProviders({fakeScript})`: bước / attempt lấy từ DB của engine đang chạy. */
  fakeScript?: (input: AgentRunInput) => FakeStep[];
  ghPath?: string;
  /** Cho `startEngine({jevFetch})`: Jev theo cài đặt gọi máy chủ giả. */
  jevFetch?: JevFetch;
}

/** {@link e2eOverrides} nối vào engine: `db()` trả DB của engine (null khi engine chưa khởi động xong). */
export function e2eDeps(env: NodeJS.ProcessEnv, db: () => Db | null): E2eDeps {
  const o = e2eOverrides(env);
  const out: E2eDeps = {};
  if (o.fakeScript) out.fakeScript = fakeScriptRunner(o.fakeScript, (cwd) => { const d = db(); return d ? runningAgentStep(d, cwd) : null; });
  if (o.ghPath) out.ghPath = o.ghPath;
  if (o.jevOrigin) out.jevFetch = jevFetchTo(o.jevOrigin);
  return out;
}
