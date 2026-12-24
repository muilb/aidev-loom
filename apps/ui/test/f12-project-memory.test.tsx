// @vitest-environment jsdom
// T-12-33: tab Memory của project (F12 R3b) trong khung thật với engine giả: cấu hình chỉ xem (contracts chưa có ghi đè memory
// trong cài đặt project), nguồn wiki / consolidator "có ở Phase 3", ràng buộc nhóm `memoryProposals`, chi phí 30 ngày
// (`memory.usage`, `memory.metrics`), mở màn Memory với project này (F16 R5).
import { ApiFailure, apiError, EMPTY_MEMORY_USAGE, type ApiOutput } from '@aidev/contracts';
import { act, cleanup, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { FakeHandlers } from '../src/dev/fake-engine.ts';
import { createFakeProjectConfig, type FakeConfigSeed } from '../src/screens/projects/fake-config.ts';
import { FAKE_PROJECT_IDS, createFakeProjects, fakeProject } from '../src/screens/projects/fake.ts';
import { SAVE_DEBOUNCE_MS } from '../src/shell/PersistedShell.tsx';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);

const { webShop: WEB, api: API } = FAKE_PROJECT_IDS;
const TOTALS = { injectTokensEst: 12_345, readTokensEst: 678, consolidateTokens: 0, decisionCalls: 3, decisionTokens: 900 };
const usage = (): ApiOutput<'memory.usage'> => ({ totals: TOTALS, items: [], nextCursor: null });

async function open({ over = {}, config = {}, lng = 'vi' }: { over?: FakeHandlers; config?: FakeConfigSeed; lng?: 'vi' | 'ja' } = {}) {
  const projects = createFakeProjects([fakeProject({ id: WEB, name: 'web-shop', path: 'D:\\repos\\web shop' }), fakeProject({ id: API, name: 'api', path: 'D:\\repos\\api' })]);
  const settings = seededSettings({ lastScreen: 'projects', selectedProjectId: WEB, projects: { projectId: API, tab: 'memory' } }, lng);
  const env = await renderInShell({ ...projects.handlers, ...settings.handlers, ...createFakeProjectConfig(config).handlers, 'memory.usage': usage, ...over }, lng);
  const panel = await screen.findByRole('tabpanel', { name: lng === 'vi' ? 'Memory' : 'メモリー' });
  const inputs = (name: string) => env.engine.calls.filter((c) => c.name === name).map((c) => c.input);
  return { ...env, panel, user: userEvent.setup(), inputs, ui: () => settings.current().ui };
}

const activeScreen = () => document.querySelector('.shell-screen:not([hidden])')?.getAttribute('data-screen');
/** Giá trị `<dd>` ngay sau `<dt>` có nhãn `label`. */
const value = (panel: HTMLElement, label: string) => within(panel).getByText(label, { selector: 'dt' }).nextElementSibling?.textContent;

describe('Tab Memory của project (T-12-33)', () => {
  it('F12 R3b, F15 R14: cấu hình chỉ xem theo mặc định + chỉ tới .aidev/memory.yaml; không có ô sửa; wiki và consolidator "Có ở Phase 3."', async () => {
    const env = await open();
    expect(env.panel.textContent).toContain('.aidev/memory.yaml');
    expect(value(env.panel, 'Bật / tắt')).toBe('Bật (mặc định)');
    expect(value(env.panel, 'Mức')).toBe('standard');
    expect(value(env.panel, 'Chiến lược')).toBe('active score@1 · shadow navigate@1');
    expect(value(env.panel, 'Holdout')).toBe('0 % session chạy không memory');
    expect(value(env.panel, 'Nguồn wiki')).toBe('Có ở Phase 3.');
    expect(within(env.panel).getAllByText('Consolidator', { selector: 'dt' })[0]?.nextElementSibling?.textContent).toBe('Có ở Phase 3.');
    // F15 R1: chưa API nào trả kích thước file lõi → "chưa có", vẫn nêu ngưỡng 8 KB.
    expect(value(env.panel, 'Kích thước CLAUDE.md / AGENTS.md')).toBe('chưa có');
    expect(env.panel.textContent).toContain('8 KB');
    expect(env.panel.querySelectorAll('input, select, textarea')).toHaveLength(0);
    expect(within(env.panel).queryByText('Nhóm quy định.')).toBeNull();
    expect(env.inputs('project.update')).toEqual([]);
  });

  it('F15 R47, R49: chi phí 30 ngày từ memory.usage của đúng project, phần ước lượng có nhãn; engine chưa có memory.metrics → câu "chưa có", không báo lỗi', async () => {
    const env = await open();
    expect(await within(env.panel).findByText('12.345 token (ước lượng)')).toBeTruthy();
    expect(value(env.panel, 'Agent đọc file memory')).toBe('678 token (ước lượng)');
    expect(value(env.panel, 'Gọi Jev (memory.*)')).toBe('3 lần, 900 token');
    expect(env.inputs('memory.usage')).toEqual([{ projectId: API, range: '30d', limit: 1 }]);
    expect(await within(env.panel).findByText('Chưa có số theo mức và chiến lược.')).toBeTruthy();
    expect(within(env.panel).queryByRole('alert')).toBeNull();
  });

  it('F15 R49: memory.metrics có số → bảng theo mức và chiến lược', async () => {
    const metrics = (): ApiOutput<'memory.metrics'> => ({
      strategies: [],
      cost: [
        { level: 'standard', strategy: 'score@1', totals: { ...EMPTY_MEMORY_USAGE, injectTokensEst: 4000 } },
        { level: 'lean', strategy: 'score@1', totals: { ...EMPTY_MEMORY_USAGE, injectTokensEst: 1000, readTokensEst: 20 } },
      ],
    });
    const env = await open({ over: { 'memory.metrics': metrics } });
    const table = await within(env.panel).findByRole('table', { name: 'Theo mức và chiến lược (token)' });
    const rows = within(table).getAllByRole('row').map((r) => [...r.querySelectorAll('td')].map((c) => c.textContent));
    expect(rows.slice(1)).toEqual([
      ['standard', 'score@1', '4.000', '0', '0'],
      ['lean', 'score@1', '1.000', '20', '0'],
    ]);
    expect(env.inputs('memory.metrics')).toEqual([{ projectId: API, range: '30d' }]);
  });

  it('F15 R49: memory.usage chưa có ở engine → "chưa có"; lỗi khác → báo kèm mã, không hiện số 0', async () => {
    const env = await open({ over: { 'memory.usage': () => Promise.reject(new ApiFailure(apiError('unsupported', 'x'))) } });
    const cost = within(env.panel).getByRole('heading', { name: 'Chi phí memory 30 ngày' }).parentElement as HTMLElement;
    expect(await within(cost).findByText('chưa có')).toBeTruthy();
    expect(within(cost).queryByRole('alert')).toBeNull();
    cleanup();
    const broken = await open({ over: { 'memory.usage': () => Promise.reject(new ApiFailure(apiError('internal', 'x'))) } });
    expect((await within(broken.panel).findByRole('alert')).textContent).toBe('không đọc được (mã internal)');
    expect(within(broken.panel).queryByText(/token \(ước lượng\)/)).toBeNull();
  });

  it('F15 R36, 02 §12.1: nhóm đặt memory_proposals: deny → nhãn "Nhóm quy định." kèm nguồn và giá trị; không đọc được ràng buộc → báo', async () => {
    const env = await open({ config: { team: { restrict: { memoryProposals: 'deny' }, source: { memoryProposals: 'team' } } } });
    const note = await within(env.panel).findByRole('note');
    expect(note.textContent).toContain('Nhóm quy định.');
    expect(note.textContent).toContain('bản nhóm trên origin');
    expect(note.textContent).toContain('Không đề xuất memory từ session; vẫn đọc memory đã có.');
    cleanup();
    const broken = await open({ over: { 'project.config': () => Promise.reject(new ApiFailure(apiError('internal', 'x'))) } });
    expect((await within(broken.panel).findByText(/Không đọc được ràng buộc nhóm/)).textContent).toContain('mã internal');
  });

  it('F12 R3b, F16 R5: "Mở màn Memory" → màn Memory với project này; project đang chọn của app không đổi; Lùi về lại tab', async () => {
    const env = await open();
    await env.user.click(within(env.panel).getByRole('button', { name: 'Mở màn Memory' }));
    expect(activeScreen()).toBe('memory');
    await act(() => new Promise((r) => setTimeout(r, SAVE_DEBOUNCE_MS + 50)));
    expect(env.ui()).toMatchObject({ lastScreen: 'memory', selectedProjectId: WEB, memory: { projectId: API } });
    await env.user.keyboard('{Alt>}{ArrowLeft}{/Alt}');
    expect(activeScreen()).toBe('projects');
    expect(screen.getByRole('tab', { name: 'Memory' }).getAttribute('aria-selected')).toBe('true');
  });

  it('NFR-10: tiếng Nhật — nhãn, số theo locale, nút mở màn Memory', async () => {
    const env = await open({ lng: 'ja' });
    expect(await within(env.panel).findByText('12,345 トークン（推定）')).toBeTruthy();
    expect(value(env.panel, 'wiki ソース')).toBe('Phase 3 で対応します。');
    expect(within(env.panel).getByRole('button', { name: 'メモリ画面を開く' })).toBeTruthy();
  });
});
