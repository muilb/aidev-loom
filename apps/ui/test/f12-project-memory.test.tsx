// @vitest-environment jsdom
// T-12-33: tab Memory của project (F12 R3b) trong khung thật với engine giả: cấu hình từ `memory.config` (giá trị hiệu lực +
// nguồn từng ô), đặt / bỏ ghi đè qua `project.update.settings.memory`, lỗi theo ô, file lõi > 8 KB, nguồn wiki / ghi nhớ tạm
// "có ở Phase 3", ràng buộc nhóm `memoryProposals`, chi phí 30 ngày (`memory.usage`, `memory.metrics`), mở màn Memory (F16 R5).
import { ApiFailure, apiError, DEFAULT_PROJECT_SETTINGS, EMPTY_MEMORY_USAGE, type ApiOutput, type ProjectMemorySettings } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { FakeHandlers } from '../src/dev/fake-engine.ts';
import { createFakeProjectConfig, type FakeConfigSeed } from '../src/screens/projects/fake-config.ts';
import { createFakeMemoryConfig, type FakeMemoryConfigSeed } from '../src/screens/projects/fake-memory-config.ts';
import { FAKE_PROJECT_IDS, createFakeProjects, fakeProject } from '../src/screens/projects/fake.ts';
import { SAVE_DEBOUNCE_MS } from '../src/shell/PersistedShell.tsx';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);

const { webShop: WEB, api: API } = FAKE_PROJECT_IDS;
const TOTALS = { injectTokensEst: 12_345, readTokensEst: 678, consolidateTokens: 0, decisionCalls: 3, decisionTokens: 900 };
const usage = (): ApiOutput<'memory.usage'> => ({ totals: TOTALS, items: [], nextCursor: null });

interface OpenOptions {
  over?: FakeHandlers;
  config?: FakeConfigSeed;
  lng?: 'vi' | 'ja';
  /** Ghi đè memory đang lưu trên máy của project `api`. */
  memory?: ProjectMemorySettings;
  mem?: FakeMemoryConfigSeed;
}

async function open({ over = {}, config = {}, lng = 'vi', memory = {}, mem = {} }: OpenOptions = {}) {
  const apiProject = fakeProject({ id: API, name: 'api', path: 'D:\\repos\\api', settings: { ...structuredClone(DEFAULT_PROJECT_SETTINGS), memory } });
  const projects = createFakeProjects([fakeProject({ id: WEB, name: 'web-shop', path: 'D:\\repos\\web shop' }), apiProject]);
  const settings = seededSettings({ lastScreen: 'projects', selectedProjectId: WEB, projects: { projectId: API, tab: 'memory' } }, lng);
  const memoryConfig = createFakeMemoryConfig(projects.list, { [API]: mem }).handlers;
  const env = await renderInShell({ ...projects.handlers, ...settings.handlers, ...createFakeProjectConfig(config).handlers, ...memoryConfig, 'memory.usage': usage, ...over }, lng);
  const panel = await screen.findByRole('tabpanel', { name: lng === 'vi' ? 'Memory' : 'メモリ' });
  const inputs = (name: string) => env.engine.calls.filter((c) => c.name === name).map((c) => c.input);
  return { ...env, panel, user: userEvent.setup(), inputs, ui: () => settings.current().ui };
}

const activeScreen = () => document.querySelector('.shell-screen:not([hidden])')?.getAttribute('data-screen');
/** Giá trị `<dd>` ngay sau `<dt>` có nhãn `label`. */
const value = (panel: HTMLElement, label: string) => within(panel).getByText(label, { selector: 'dt' }).nextElementSibling?.textContent;
/** Hàng cấu hình memory theo nhãn; `shown` = [giá trị trong ô, nguồn]. */
const group = (panel: HTMLElement, name: string) => within(panel).getByRole('group', { name });
const findGroup = (panel: HTMLElement, name: string) => within(panel).findByRole('group', { name });
const shown = (g: HTMLElement) => [g.querySelector<HTMLInputElement>('.sh-input')?.value, g.querySelector('.pj-mem-source')?.textContent];
const card = (panel: HTMLElement, name: string) => within(panel).getByRole('heading', { name }).closest('section') as HTMLElement;
/** Nút "Lưu" của cả thẻ cấu hình. */
const save = (panel: HTMLElement) => within(card(panel, 'Cấu hình memory')).getByRole('button', { name: 'Lưu' });

describe('Tab Memory của project (T-12-33)', () => {
  it('F12 R3b, F15 R14: mỗi ô hiện giá trị hiệu lực và nguồn (ghi đè trên máy / .aidev/memory.yaml / mặc định); wiki "Phase 3", bật tắt ghi nhớ tạm', async () => {
    const env = await open({ mem: { file: { schema: 'aidev/memory@1', level: 'lean', holdout: 10 } }, memory: { retrieval: { active: 'navigate@1', shadow: [] } } });
    const enabled = await findGroup(env.panel, 'Bật / tắt');
    expect(shown(enabled)).toEqual(['on', 'mặc định']);
    expect(within(enabled).queryByRole('button', { name: /Bỏ ghi đè/ })).toBeNull();
    expect(shown(group(env.panel, 'Mức'))).toEqual(['lean', 'theo file memory của .aidev/']);
    const strategy = group(env.panel, 'Chiến lược');
    expect(shown(strategy)).toEqual(['navigate@1', 'ghi đè trên máy']);
    expect(within(strategy).queryByRole('checkbox', { checked: true })).toBeNull();
    // Khoá không có trong file → bỏ ghi đè thì về mặc định.
    expect(within(strategy).getByRole('button', { name: 'Bỏ ghi đè (về mặc định)' })).toBeTruthy();
    const holdout = group(env.panel, 'Holdout');
    expect(shown(holdout)).toEqual(['10', 'theo file memory của .aidev/']);
    // F15 R52: bật holdout → cảnh báo; Phase 2 chỉ lưu.
    expect(holdout.textContent).toContain('10 % session sẽ chạy không có memory.');
    expect(holdout.textContent).toContain('Phase 2 chỉ lưu giá trị, chưa chạy holdout');
    const consolidator = group(env.panel, 'Ghi nhớ tạm');
    expect(shown(consolidator)).toEqual(['session_end@1', 'mặc định']);
    expect(consolidator.textContent).toContain('Bật thì agent ghi lại điều rút ra');
    expect(value(env.panel, 'Nguồn wiki')).toBe('Có ở Phase 3.');
    expect(within(env.panel).getByText('CLAUDE.md', { selector: 'code' }).closest('.pj-field')?.textContent).toBe('CLAUDE.md1.200 byte');
    expect(within(env.panel).getByRole('button', { name: 'Bỏ mọi ghi đè memory trên máy' })).toBeTruthy();
    expect(within(env.panel).queryByText('Nhóm quy định.')).toBeNull();
    expect(env.inputs('memory.config')).toContainEqual({ projectId: API });
    expect(env.inputs('project.update')).toEqual([]);
  });

  it('F12 R3b: sửa một ô rồi Lưu gửi đúng khoá đó, đọc lại memory.config; bỏ ghi đè từng ô gửi null và về giá trị file', async () => {
    const env = await open({ mem: { file: { schema: 'aidev/memory@1', level: 'lean' } } });
    const level = await findGroup(env.panel, 'Mức');
    const reads = env.inputs('memory.config').length;
    expect(save(env.panel)).toHaveProperty('disabled', true);
    await env.user.selectOptions(within(level).getByRole('combobox', { name: 'Mức' }), 'deep');
    expect(shown(level)).toEqual(['deep', 'theo file memory của .aidev/']);
    await env.user.click(save(env.panel));
    await waitFor(() => expect(shown(group(env.panel, 'Mức'))).toEqual(['deep', 'ghi đè trên máy']));
    expect(within(card(env.panel, 'Cấu hình memory')).getByRole('status').textContent).toBe('Đã lưu — áp dụng cho session mới.');
    expect(env.inputs('memory.config').length).toBeGreaterThan(reads);
    await env.user.click(within(group(env.panel, 'Mức')).getByRole('button', { name: 'Bỏ ghi đè (theo file memory của .aidev/)' }));
    await waitFor(() => expect(shown(group(env.panel, 'Mức'))).toEqual(['lean', 'theo file memory của .aidev/']));
    expect(env.inputs('project.update')).toEqual([
      { projectId: API, settings: { memory: { level: 'deep' } } },
      { projectId: API, settings: { memory: { level: null } } },
    ]);
  });

  it('F12 R3b, R25: nhiều ô chưa lưu → một nút Lưu gửi chung một lần; Hoàn tác về giá trị đang dùng, không gọi engine', async () => {
    const env = await open();
    const edit = async () => {
      await env.user.selectOptions(within(await findGroup(env.panel, 'Bật / tắt')).getByRole('combobox'), 'off');
      const strategy = group(env.panel, 'Chiến lược');
      // Đổi active sang chiến lược đang là shadow → bỏ nó khỏi shadow (contracts cấm active nằm trong shadow).
      await env.user.selectOptions(within(strategy).getByRole('combobox', { name: 'Chiến lược active' }), 'navigate@1');
      expect(within(strategy).queryByRole('checkbox', { name: 'navigate@1' })).toBeNull();
      await env.user.click(within(strategy).getByRole('checkbox', { name: 'score@1' }));
      const box = within(group(env.panel, 'Holdout')).getByRole('textbox', { name: 'Holdout (%)' });
      await env.user.clear(box);
      await env.user.type(box, '20');
      await env.user.selectOptions(within(group(env.panel, 'Ghi nhớ tạm')).getByRole('combobox'), 'off');
      expect(card(env.panel, 'Cấu hình memory').textContent).toContain('4 thay đổi chưa lưu');
    };
    await edit();
    await env.user.click(within(env.panel).getByRole('button', { name: 'Hoàn tác' }));
    expect(['Bật / tắt', 'Chiến lược', 'Holdout', 'Ghi nhớ tạm'].map((n) => shown(group(env.panel, n))[0])).toEqual(['on', 'score@1', '0', 'session_end@1']);
    expect(env.inputs('project.update')).toEqual([]);
    await edit();
    await env.user.click(save(env.panel));
    await waitFor(() => expect(shown(group(env.panel, 'Holdout'))).toEqual(['20', 'ghi đè trên máy']));
    expect(['Bật / tắt', 'Mức', 'Chiến lược', 'Ghi nhớ tạm'].map((n) => shown(group(env.panel, n)))).toEqual([
      ['off', 'ghi đè trên máy'],
      ['standard', 'mặc định'],
      ['navigate@1', 'ghi đè trên máy'],
      ['off', 'ghi đè trên máy'],
    ]);
    expect(env.inputs('project.update')).toEqual([{ projectId: API, settings: { memory: { enabled: false, retrieval: { active: 'navigate@1', shadow: ['score@1'] }, consolidate: 'off', holdout: 20 } } }]);
  });

  it('F12 R3b: "Bỏ mọi ghi đè" gửi memory: null; mọi ô về file / mặc định, nút biến mất', async () => {
    const env = await open({ memory: { level: 'deep', holdout: 5 } });
    expect(shown(await findGroup(env.panel, 'Mức'))).toEqual(['deep', 'ghi đè trên máy']);
    await env.user.click(within(env.panel).getByRole('button', { name: 'Bỏ mọi ghi đè memory trên máy' }));
    await waitFor(() => expect(shown(group(env.panel, 'Mức'))).toEqual(['standard', 'mặc định']));
    expect(shown(group(env.panel, 'Holdout'))).toEqual(['0', 'mặc định']);
    expect(within(env.panel).queryByRole('button', { name: 'Bỏ mọi ghi đè memory trên máy' })).toBeNull();
    expect(env.inputs('project.update')).toEqual([{ projectId: API, settings: { memory: null } }]);
  });

  it('F12 R3b: invalid_input hiện tại đúng ô theo fieldErrors settings.memory.<khoá>; holdout không phải số → báo, không gọi engine', async () => {
    const env = await open();
    const holdout = await findGroup(env.panel, 'Holdout');
    const box = within(holdout).getByRole('textbox', { name: 'Holdout (%)' });
    await env.user.clear(box);
    await env.user.type(box, 'abc');
    expect(within(holdout).queryByRole('alert')).toBeNull();
    await env.user.click(save(env.panel));
    expect(within(holdout).getByRole('alert').textContent).toBe('Nhập số nguyên từ 0 đến 100.');
    expect(env.inputs('project.update')).toEqual([]);
    // 150 > 100: engine (zod của project.update) trả invalid_input với fieldErrors `settings.memory.holdout`.
    await env.user.clear(box);
    await env.user.type(box, '150');
    await env.user.click(save(env.panel));
    expect((await within(holdout).findByRole('alert')).textContent).toBe('Giá trị không hợp lệ.');
    expect(within(env.panel).getAllByRole('alert')).toHaveLength(1);
    expect(shown(holdout)[0]).toBe('150');
    await env.user.type(box, '{Backspace}');
    expect(within(env.panel).queryByRole('alert')).toBeNull();
    expect(env.inputs('project.update')).toEqual([{ projectId: API, settings: { memory: { holdout: 150 } } }]);
    cleanup();
    const reject = (fieldErrors?: Record<string, string>) => () => Promise.reject(new ApiFailure(apiError(fieldErrors ? 'invalid_input' : 'internal', 'x', fieldErrors ? { fieldErrors } : {})));
    const other = await open({ over: { 'project.update': reject({ 'settings.memory.retrieval.shadow': 'active_in_shadow' }) } });
    const strategy = await findGroup(other.panel, 'Chiến lược');
    await other.user.selectOptions(within(strategy).getByRole('combobox'), 'navigate@1');
    await other.user.click(save(other.panel));
    expect((await within(strategy).findByRole('alert')).textContent).toBe('Giá trị không hợp lệ.');
    cleanup();
    const broken = await open({ over: { 'project.update': reject() } });
    const level = await findGroup(broken.panel, 'Mức');
    await broken.user.selectOptions(within(level).getByRole('combobox'), 'deep');
    await broken.user.click(save(broken.panel));
    await waitFor(() => expect(within(card(broken.panel, 'Cấu hình memory')).getByRole('status').textContent).toBe('Không thực hiện được (mã internal).'));
    expect(within(broken.panel).queryByRole('alert')).toBeNull();
  });

  it('F15 R1: file lõi > 8 KB (MEMORY_CORE_WARN_BYTES) → cảnh báo; đúng 8 KB không cảnh báo; bytes null = không phải file thường; không có file', async () => {
    const env = await open({ mem: { coreFiles: [{ path: 'CLAUDE.md', bytes: 8193 }, { path: 'AGENTS.md', bytes: null }] } });
    const big = await within(env.panel).findByRole('note');
    expect(big.textContent).toBe('8.193 byte, lớn hơn 8 KB');
    expect(within(env.panel).getByText('AGENTS.md', { selector: 'code' }).closest('.pj-field')?.textContent).toBe('AGENTS.mdkhông phải file thường');
    cleanup();
    const edge = await open({ mem: { coreFiles: [{ path: 'AGENTS.md', bytes: 8192 }] } });
    expect((await within(edge.panel).findByText('AGENTS.md', { selector: 'code' })).closest('.pj-field')?.textContent).toBe('AGENTS.md8.192 byte');
    expect(within(edge.panel).queryByRole('note')).toBeNull();
    cleanup();
    const none = await open({ mem: { coreFiles: [] } });
    expect(await within(none.panel).findByText('Không có CLAUDE.md / AGENTS.md ở commit cấu hình.')).toBeTruthy();
  });

  it('F15 R14: .aidev/memory.yaml bị bỏ qua → lý do ngắn, các ô theo mặc định', async () => {
    const env = await open({ mem: { file: null, issue: 'yaml_invalid' } });
    expect((await within(env.panel).findByRole('note')).textContent).toBe('.aidev/memory.yaml bị bỏ qua, đang dùng mặc định (yaml_invalid).');
    expect(shown(group(env.panel, 'Mức'))).toEqual(['standard', 'mặc định']);
  });

  it('F15 §6: memory.config lỗi → một câu gọn theo mã, tab vẫn dùng được (chi phí, nút mở màn Memory)', async () => {
    const fail = (code: 'unsupported' | 'not_found' | 'internal', reason?: string) => () => Promise.reject(new ApiFailure(apiError(code, 'x', reason ? { reason } : {})));
    const cfgSection = (panel: HTMLElement) => card(panel, 'Cấu hình memory');
    const env = await open({ over: { 'memory.config': fail('unsupported', 'not_configured') } });
    expect(await within(env.panel).findByText('Engine chưa trả cấu hình memory.')).toBeTruthy();
    expect(within(cfgSection(env.panel)).queryByRole('alert')).toBeNull();
    expect(await within(env.panel).findByText('12.345 token (ước lượng)')).toBeTruthy();
    expect(within(env.panel).getByRole('button', { name: 'Mở màn Memory' })).toBeTruthy();
    cleanup();
    const noCommit = await open({ over: { 'memory.config': fail('not_found', 'config_commit_not_found') } });
    expect((await within(cfgSection(noCommit.panel)).findByRole('alert')).textContent).toBe('Chưa có commit cấu hình của project trên máy này.');
    cleanup();
    const gone = await open({ over: { 'memory.config': fail('not_found', 'project_not_found') } });
    expect((await within(cfgSection(gone.panel)).findByRole('alert')).textContent).toBe('Không tìm thấy project.');
    cleanup();
    const broken = await open({ over: { 'memory.config': fail('internal') } });
    expect((await within(cfgSection(broken.panel)).findByRole('alert')).textContent).toBe('không đọc được (mã internal)');
    expect(within(broken.panel).queryByRole('group')).toBeNull();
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
    const cost = card(env.panel, 'Chi phí memory 30 ngày');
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
    expect(note.textContent).toContain('App không ghi nhớ từ session; vẫn đọc memory đã có.');
    expect(note.textContent).toContain('Ghi nhớ tạm không chạy dù cấu hình đặt gì.');
    expect(group(env.panel, 'Ghi nhớ tạm').contains(note)).toBe(true);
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
    expect(shown(await findGroup(env.panel, 'レベル'))).toEqual(['standard', '既定']);
    expect(within(env.panel).getByRole('button', { name: 'メモリ画面を開く' })).toBeTruthy();
  });
});
