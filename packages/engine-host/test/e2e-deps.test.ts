// T-06-41: engine bản đóng gói E2E nhận kịch bản provider giả và `gh` giả qua env (chỉ sau điều kiện `__AIDEV_E2E__`;
// bản phát hành không chứa nhánh này — apps/desktop `bundle-release.test.ts`).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgentRunInput, Db } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { E2E_FAKE_SCRIPT_ENV, E2E_GH_ENV, e2eDeps, e2eOverrides } from '../src/e2e-deps.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function file(name: string, content: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev e2e deps '));
  dirs.push(dir);
  const p = path.join(dir, name);
  fs.writeFileSync(p, content);
  return p;
}

const SCRIPT = 'schema: aidev/fake-script@1\nsteps:\n  plan:\n    - text: "Plan E2E"\n';
const input = (cwd: string): AgentRunInput => ({ prompt: 'x', cwd }) as unknown as AgentRunInput;

describe('e2eOverrides — env của engine bản E2E (T-06-41)', () => {
  it('T-06-41: không có biến → không ghi đè gì (provider giả giữ kịch bản echo, `gh` theo PATH)', () => {
    expect(e2eOverrides({})).toEqual({});
    expect(e2eOverrides({ [E2E_FAKE_SCRIPT_ENV]: '', [E2E_GH_ENV]: '' })).toEqual({});
  });

  it('T-06-41: kịch bản YAML + `gh` giả tuyệt đối → spec đã parse và đường dẫn `gh`', () => {
    const script = file('kịch bản.yaml', SCRIPT);
    const gh = file('gh.cmd', '@echo off\r\n');
    const o = e2eOverrides({ [E2E_FAKE_SCRIPT_ENV]: script, [E2E_GH_ENV]: gh });
    expect(o.fakeScript).toEqual({ steps: { plan: [{ text: 'Plan E2E' }] } });
    expect(o.ghPath).toBe(gh);
  });

  it('T-06-41: đường dẫn tương đối, file không có, YAML sai → ném (engine báo fatal thay vì chạy với provider khác)', () => {
    const gh = file('gh.cmd', '');
    expect(() => e2eOverrides({ [E2E_GH_ENV]: path.basename(gh) })).toThrow(/tuyệt đối/);
    expect(() => e2eOverrides({ [E2E_GH_ENV]: path.join(path.dirname(gh), 'không-có.cmd') })).toThrow(/không thấy file/);
    expect(() => e2eOverrides({ [E2E_GH_ENV]: path.dirname(gh) })).toThrow(/không thấy file/);
    expect(() => e2eOverrides({ [E2E_FAKE_SCRIPT_ENV]: file('sai.yaml', 'schema: khác\n') })).toThrow(/schema/);
  });
});

describe('e2eDeps — nối kịch bản vào DB của engine (T-06-41)', () => {
  it('T-06-41: chưa có DB → lượt lỗi `internal` của kịch bản (không đoán câu trả lời); không có biến → không có hàm kịch bản', () => {
    expect(e2eDeps({}, () => null)).toEqual({});
    const deps = e2eDeps({ [E2E_FAKE_SCRIPT_ENV]: file('k.yaml', SCRIPT) }, () => null);
    const events = deps.fakeScript?.(input(os.tmpdir())) ?? [];
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: 'event', event: { type: 'error', code: 'internal' } });
  });

  it('T-06-41: có DB → bước đang chạy của session theo cwd chọn lượt của kịch bản', () => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev e2e wt '));
    dirs.push(cwd);
    const row = { stepId: 'plan', attempt: 1, ws: JSON.stringify({ path: cwd }), projectPath: null };
    const db = { prepare: () => ({ all: () => [row] }) } as unknown as Db;
    const deps = e2eDeps({ [E2E_FAKE_SCRIPT_ENV]: file('k.yaml', SCRIPT) }, () => db);
    expect((deps.fakeScript?.(input(cwd)) ?? []).map((s) => (s.kind === 'event' ? s.event.type : s.kind))).toEqual(['text', 'usage', 'usage', 'done']);
    expect(deps.fakeScript?.(input(cwd))[0]).toEqual({ kind: 'event', event: { type: 'text', text: 'Plan E2E' } });
  });
});
