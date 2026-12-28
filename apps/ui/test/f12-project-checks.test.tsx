// @vitest-environment jsdom
// T-12-31: tab Checks của project (F12 R3, R23; F08 R1b, R7) trong khung thật với engine giả: check ở commit cấu hình
// (`project.checks`), file thiếu / sai kèm lý do (T-08-13, 02 §3.9b), `shared_cache` / `cache_dirs`, Self-test
// (`project.selfTestChecks`): tất cả hoặc một check, engine chưa có (T-08-09) → "chưa có ở bản này", lệnh chưa tin cậy
// → chỉ tới tab Tổng quan.
import { type ApiOutput } from '@aidev/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { FakeHandlers } from '../src/dev/fake-engine.ts';
import { FAKE_CHECKS, FAKE_CHECKS_CONFIG_SHA, FAKE_HEAD_SHA, createFakeChecks, fakeSelfTest, type FakeChecksSeed } from '../src/screens/projects/fake-checks.ts';
import { FAKE_PROJECT_IDS, createFakeProjects } from '../src/screens/projects/fake.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);

const { webShop: WEB } = FAKE_PROJECT_IDS;

async function open(seed: FakeChecksSeed = {}, { lng = 'vi', over = {} }: { lng?: 'vi' | 'ja'; over?: FakeHandlers } = {}) {
  const projects = createFakeProjects();
  const settings = seededSettings({ lastScreen: 'projects', selectedProjectId: WEB, projects: { projectId: WEB, tab: 'checks' } }, lng);
  const env = await renderInShell({ ...projects.handlers, ...settings.handlers, ...createFakeChecks(seed).handlers, ...over }, lng);
  const panel = await screen.findByRole('tabpanel', { name: lng === 'vi' ? 'Checks' : 'チェック' });
  const inputs = (name: string) => env.engine.calls.filter((c) => c.name === name).map((c) => c.input);
  return { ...env, panel, user: userEvent.setup(), reads: () => inputs('project.checks'), selfTests: () => inputs('project.selfTestChecks') };
}

const button = (panel: HTMLElement, name: string | RegExp) => within(panel).getByRole('button', { name });

describe('Tab Checks của project (T-12-31)', () => {
  it('F12 R23, F08 R1b: danh sách check ở commit cấu hình (lệnh, chuẩn bị, tuỳ chọn), cache dùng chung và thư mục giữ lại; chỉ xem', async () => {
    const env = await open();
    const table = await within(env.panel).findByRole('table', { name: '2 check' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((r) => within(r).getByRole('rowheader').textContent)).toEqual(['lint', 'unit']);
    expect(rows[0]?.textContent).toContain('pnpm.cmd lint');
    expect(rows[0]?.textContent).toContain('Tối đa 600 giây');
    expect(rows[0]?.textContent).toContain('Không đạt vẫn chạy check sau');
    expect(rows[0]?.textContent).not.toContain('Chuẩn bị:');
    expect(rows[0]?.textContent).not.toContain('Chạy lại');
    expect(rows[0]?.textContent).not.toContain('nhóm');
    expect(rows[1]?.textContent).toContain('Chuẩn bị: pnpm.cmd install --frozen-lockfile');
    expect(rows[1]?.textContent).toContain('Chạy: pnpm.cmd test');
    expect(rows[1]?.textContent).toContain('Chạy lại tối đa 1 lần nếu chập chờn');
    expect(rows[1]?.textContent).toContain('Không chạy cùng lúc với check khác trong nhóm db');
    expect(rows[1]?.textContent).not.toContain('Không đạt vẫn chạy');
    expect(env.panel.textContent).toContain(`Commit cấu hình: ${FAKE_CHECKS_CONFIG_SHA.slice(0, 7)}`);
    expect(within(within(env.panel).getByRole('list', { name: 'Cache dùng chung (shared_cache)' })).getByRole('listitem').textContent).toBe(
      'npm_config_cache → <thư mục aidev>/cache/<project>/npm',
    );
    expect(within(within(env.panel).getByRole('list', { name: 'Thư mục giữ lại trong worktree (cache_dirs)' })).getByRole('listitem').textContent).toBe('node_modules');
    // Chỉ xem: không có ô nhập; nút duy nhất là Self-test.
    expect(env.panel.querySelectorAll('input, select, textarea')).toHaveLength(0);
    expect(within(env.panel).getAllByRole('button').map((b) => b.textContent)).toEqual(['Chỉ chạy lint', 'Chỉ chạy unit', 'Self-test tất cả']);
    // Self-test đứng đầu tab, trước bảng check (T-12-56).
    expect(within(env.panel).getAllByRole('heading').map((h) => h.textContent)).toEqual(['2 check', 'Cache']);
    expect(button(env.panel, 'Self-test tất cả').compareDocumentPosition(within(env.panel).getByRole('table')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(env.reads()).toEqual([{ projectId: WEB }]);
    expect(env.selfTests()).toEqual([]);
  });

  it('F08 R7: Self-test tất cả → kết quả từng check trên HEAD (đạt, không đạt kèm exit và finding), báo HEAD khác commit cấu hình', async () => {
    const env = await open();
    await env.user.click(await within(env.panel).findByRole('button', { name: 'Self-test tất cả' }));
    const result = await within(env.panel).findByRole('region', { name: 'Kết quả self-test' });
    expect(env.selfTests()).toEqual([{ projectId: WEB }]);
    expect(result.textContent).toContain(`Kết quả trên HEAD ${FAKE_HEAD_SHA.slice(0, 7)}.`);
    expect(result.textContent).toContain(`Commit cấu hình là ${FAKE_CHECKS_CONFIG_SHA.slice(0, 7)}: session mới vẫn dùng check ở commit cấu hình.`);
    const items = within(result).getAllByRole('listitem').filter((li) => li.classList.contains('ck-check'));
    expect(items.map((li) => li.querySelector('.ck-name')?.textContent)).toEqual(['lint', 'unit']);
    expect(items[0]?.textContent).toContain('đạt:');
    expect(items[0]?.textContent).not.toContain('exit');
    expect(items[1]?.textContent).toContain('không đạt:');
    expect(items[1]?.textContent).toContain('exit 1');
    expect(items[1]?.textContent).toContain('1 test không đạt');
    expect(within(items[1] as HTMLElement).getByRole('table', { name: '1 finding' }).textContent).toContain('src/cart.test.ts:12');
  });

  it('F08 R7: HEAD trùng commit cấu hình → không báo khác; "Chỉ chạy unit" gửi đúng một tên', async () => {
    const env = await open({ selfTest: (input) => ({ ...fakeSelfTest(input), headSha: FAKE_CHECKS_CONFIG_SHA }) });
    await env.user.click(await within(env.panel).findByRole('button', { name: 'Chỉ chạy unit' }));
    const result = await within(env.panel).findByRole('region', { name: 'Kết quả self-test' });
    expect(env.selfTests()).toEqual([{ projectId: WEB, checks: ['unit'] }]);
    expect(result.textContent).not.toContain('Commit cấu hình là');
    expect([...result.querySelectorAll('.ck-name')].map((n) => n.textContent)).toEqual(['unit']);
  });

  it('F08 R7, NFR-09: đang chạy → "Đang chạy self-test…", mọi nút Self-test bị khoá, focus về vùng kết quả; xong thì mở lại', async () => {
    let finish: (v: ApiOutput<'project.selfTestChecks'>) => void = () => {};
    const env = await open({ selfTest: () => new Promise((resolve) => (finish = resolve)) });
    const all = await within(env.panel).findByRole('button', { name: 'Self-test tất cả' });
    all.focus();
    await env.user.keyboard('{Enter}');
    expect(await within(env.panel).findByRole('status')).toHaveProperty('textContent', 'Đang chạy self-test…');
    for (const name of ['Self-test tất cả', 'Chỉ chạy lint', 'Chỉ chạy unit']) expect((button(env.panel, name) as HTMLButtonElement).disabled).toBe(true);
    expect(env.panel.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.getAttribute('aria-live')).toBe('polite');
    finish(fakeSelfTest({ projectId: WEB }));
    await within(env.panel).findByRole('region', { name: 'Kết quả self-test' });
    expect((button(env.panel, 'Self-test tất cả') as HTMLButtonElement).disabled).toBe(false);
  });

  it('F08 R7 (T-08-09 chưa có): engine trả unsupported → "chưa chạy được Self-test" dạng gợi ý, không báo lỗi', async () => {
    const env = await open({ selfTest: 'unsupported' });
    await env.user.click(await within(env.panel).findByRole('button', { name: 'Self-test tất cả' }));
    expect(await within(env.panel).findByText('Bản aidev này chưa chạy được Self-test.')).toBeTruthy();
    expect(within(env.panel).queryByRole('alert')).toBeNull();
    expect(within(env.panel).queryByRole('region', { name: 'Kết quả self-test' })).toBeNull();
  });

  it('INV-21 (UI): lệnh ở HEAD chưa tin cậy (trust_required) → cảnh báo, nút mở tab Tổng quan', async () => {
    const env = await open({ selfTest: 'trust_required' });
    await env.user.click(await within(env.panel).findByRole('button', { name: 'Self-test tất cả' }));
    const alert = await within(env.panel).findByRole('alert');
    expect(alert.textContent).toContain('Lệnh check ở HEAD chưa được tin cậy nên không chạy.');
    await env.user.click(within(alert).getByRole('button', { name: 'Mở tab Tổng quan' }));
    expect(screen.getByRole('tab', { name: 'Tổng quan' }).getAttribute('aria-selected')).toBe('true');
  });

  it('F08 R7: lỗi khác → báo kèm mã; bấm lại chạy lại được', async () => {
    let fail = true;
    const env = await open({
      selfTest: (input) => {
        if (fail) throw new Error('boom');
        return fakeSelfTest(input);
      },
    });
    await env.user.click(await within(env.panel).findByRole('button', { name: 'Self-test tất cả' }));
    expect((await within(env.panel).findByRole('alert')).textContent).toMatch(/^Self-test không chạy được \(mã [a-z_]+\)\.$/);
    fail = false;
    await env.user.click(button(env.panel, 'Self-test tất cả'));
    await within(env.panel).findByRole('region', { name: 'Kết quả self-test' });
    expect(within(env.panel).queryByRole('alert')).toBeNull();
  });

  it('02 §3.9b, F12 R2c (T-08-13 phần UI): checks.yaml sai định dạng → cảnh báo kèm câu lý do của engine; không có bảng, không có mục cache', async () => {
    const env = await open({ checks: () => ({ ...FAKE_CHECKS, problem: 'invalid', message: 'checks.unit.run: Required', checks: [], sharedCache: {}, cacheDirs: [] }) });
    const note = await within(env.panel).findByRole('note');
    expect(note.textContent).toContain('.aidev/checks.yaml sai định dạng nên app bỏ qua file.');
    expect(note.textContent).toContain('checks.unit.run: Required');
    expect(within(env.panel).queryByRole('table')).toBeNull();
    // Không nói "chưa khai check nào" khi file bị bỏ qua.
    expect(env.panel.textContent).not.toContain('chưa khai check');
    expect(env.panel.textContent).not.toContain('shared_cache');
    // Self-test đọc file ở HEAD (có thể đã sửa) nên vẫn chạy được; không có nút từng check.
    expect(within(env.panel).getAllByRole('button').map((b) => b.textContent)).toEqual(['Self-test tất cả']);
  });

  it('02 §3.9b: không có file → báo thiếu (không có câu lý do khi engine không trả); major lạ → báo cần cập nhật aidev', async () => {
    const env = await open({ checks: () => ({ configSha: null, problem: 'missing', checks: [], sharedCache: {}, cacheDirs: [] }) });
    const note = await within(env.panel).findByRole('note');
    expect(note.textContent).toBe('Repo chưa có .aidev/checks.yaml. Workflow có bước check sẽ không tạo được session tới khi thêm file này.');
    expect(env.panel.textContent).toContain('Commit cấu hình: chưa đọc được');
    cleanup();
    const major = await open({ checks: () => ({ ...FAKE_CHECKS, problem: 'unsupported_major', message: 'Cần aidev hỗ trợ checks@2', checks: [], sharedCache: {}, cacheDirs: [] }) });
    const n2 = await within(major.panel).findByRole('note');
    expect(n2.textContent).toContain('chưa hỗ trợ nên app bỏ qua file');
    expect(n2.textContent).toContain('Cần aidev hỗ trợ checks@2');
  });

  it('F12 R23: file hợp lệ mà chưa khai check, không khai cache → nói rõ từng mục rỗng', async () => {
    const env = await open({ checks: () => ({ ...FAKE_CHECKS, checks: [], sharedCache: {}, cacheDirs: [] }) });
    expect(await within(env.panel).findByText('.aidev/checks.yaml chưa khai check nào.')).toBeTruthy();
    expect(within(env.panel).getByText('Không khai cache dùng chung.')).toBeTruthy();
    expect(within(env.panel).getByText('Không khai thư mục giữ lại.')).toBeTruthy();
    expect(within(env.panel).queryByRole('note')).toBeNull();
    cleanup();
    // Một check: nút "Chỉ chạy …" trùng với Self-test tất cả nên không hiện.
    const one = await open({ checks: () => ({ ...FAKE_CHECKS, checks: FAKE_CHECKS.checks.slice(0, 1) }) });
    await within(one.panel).findByRole('table', { name: '1 check' });
    expect(within(one.panel).getAllByRole('button').map((b) => b.textContent)).toEqual(['Self-test tất cả']);
  });

  it('F12 R23: đọc lỗi → báo kèm mã, Thử lại đọc lại; mở lại tab → đọc lại (checks.yaml đổi ngoài app)', async () => {
    let fail = true;
    const env = await open({}, { over: { 'project.checks': () => (fail ? Promise.reject(new Error('x')) : FAKE_CHECKS) } });
    const alert = await within(env.panel).findByRole('alert');
    expect(alert.textContent).toMatch(/^Không đọc được dữ liệu \(mã [a-z_]+\)\./);
    fail = false;
    await env.user.click(within(alert).getByRole('button', { name: 'Thử lại' }));
    await within(env.panel).findByRole('table');
    const before = env.reads().length;
    await env.user.click(screen.getByRole('tab', { name: 'Tổng quan' }));
    await env.user.click(screen.getByRole('tab', { name: 'Checks' }));
    await waitFor(() => expect(env.reads().length).toBe(before + 1));
  });

  it('NFR-10 (JA): tab hiện bằng tiếng Nhật', async () => {
    const env = await open({}, { lng: 'ja' });
    expect(await within(env.panel).findByRole('table', { name: 'チェック 2 件' })).toBeTruthy();
    expect(button(env.panel, 'すべてセルフテスト')).toBeTruthy();
    await env.user.click(button(env.panel, 'unit のみ実行'));
    expect(await within(env.panel).findByRole('region', { name: 'セルフテストの結果' })).toBeTruthy();
  });
});
