// @vitest-environment jsdom
// Ô ghép project với trạm ở Projects › Tổng quan (F17 R3, F12 R23; T-17-22).
import { ApiFailure, apiError, type BoardStatus, type StationProject } from '@aidev/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createDevEngine } from '../src/dev/fake-engine.ts';
import { FAKE_JOINED, fakeId } from '../src/screens/board/fake-data.ts';
import { createFakeBoard } from '../src/screens/board/fake.ts';
import { FAKE_PROJECT_IDS } from '../src/screens/projects/fake.ts';
import { createFakeSettings, defaultFakeSettings } from '../src/screens/settings/fake.ts';
import { installDomStubs, renderShellApp } from './shell/helpers.tsx';

const { webShop: WEB, api: API } = FAKE_PROJECT_IDS;
const SLOW = { timeout: 5000 };

beforeAll(installDomStubs);
afterEach(cleanup);

async function open({ projectId = API, status = {}, lng = 'vi', items, listed }: { projectId?: string; status?: Partial<BoardStatus>; lng?: 'vi' | 'ja'; items?: []; listed?: StationProject[] } = {}) {
  const engine = createDevEngine();
  const base = defaultFakeSettings(lng);
  const settings = createFakeSettings({ ...base, ui: { ...base.ui, lastScreen: 'projects', selectedProjectId: projectId, projects: { projectId, tab: 'overview' } } });
  settings.setJoined(FAKE_JOINED);
  const station = createFakeBoard({ status, emit: (e) => engine.emit('board', e), ...(items ? { stationProjects: items } : {}) });
  for (const [name, handler] of Object.entries({ ...settings.handlers, ...station.handlers })) engine.handle(name as never, handler as never);
  if (listed) engine.handle('board.projects', () => ({ items: listed, linkedId: null, suggestedId: null }));
  await renderShellApp(lng, { engine });
  const card = within(await screen.findByRole('region', { name: lng === 'vi' ? 'Bảng việc của nhóm' : 'チームのタスクボード' }, SLOW));
  return { engine, station, card, user: userEvent.setup(), sent: () => engine.calls.filter((c) => c.name === 'board.linkProject').map((c) => c.input) };
}

describe('Tổng quan: ghép project với trạm', () => {
  it('AC-17-24: gợi ý project cùng repo, chưa ghép khi chưa bấm; ghép bằng bàn phím; bỏ ghép qua hộp hỏi', async () => {
    const { card, user, sent } = await open();
    const select = await card.findByLabelText<HTMLSelectElement>('Project trên trạm', undefined, SLOW);
    expect(select.selectedOptions[0]?.textContent).toBe('api (API) · chưa có địa chỉ repo');
    expect(card.getByText(/Gợi ý vì cùng địa chỉ repo/)).toBeTruthy();
    expect(sent()).toEqual([]);
    select.focus();
    await user.tab();
    await user.keyboard('{Enter}');
    expect(await card.findByText('Đã ghép với api (API) trên trạm.')).toBeTruthy();
    expect(sent()).toEqual([{ projectId: API, target: { stationProjectId: fakeId('P', 2) } }]);

    await user.click(card.getByRole('button', { name: 'Bỏ ghép' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Bỏ ghép với api?' }));
    expect(sent()).toHaveLength(1);
    await user.click(dialog.getByRole('button', { name: 'Bỏ ghép' }));
    expect(await card.findByLabelText('Project trên trạm')).toBeTruthy();
    expect(sent()[1]).toEqual({ projectId: API, target: null });
  });

  it('AC-17-24 (ja): tạo project mới; mã sai thì báo ở ô, mã trùng thì trạm từ chối và nói rõ', async () => {
    const { card, user, sent } = await open({ lng: 'ja' });
    await user.selectOptions(await card.findByLabelText('ステーションのプロジェクト', undefined, SLOW), 'new');
    const key = card.getByLabelText<HTMLInputElement>('プロジェクトキー');
    expect(key.value).toBe('API');
    await user.clear(key);
    await user.type(key, '1{Enter}');
    expect(key.getAttribute('aria-invalid')).toBe('true');
    expect(sent()).toEqual([]);
    await user.clear(key);
    await user.type(key, 'api{Enter}');
    expect((await card.findByRole('alert')).textContent).toMatch(/既にあります/);
    await user.clear(key);
    await user.type(key, 'API2{Enter}');
    expect(await card.findByText('ステーションの api（API2）に紐付け済みです。')).toBeTruthy();
    expect(sent().at(-1)).toEqual({ projectId: API, target: { newKey: 'API2', name: 'api' } });
  });

  it('AC-17-24: người khác tạo project trên trạm sau khi mình đã mở Projects → sang màn khác rồi quay lại thì thấy gợi ý', async () => {
    const { engine, card, user, sent } = await open({ listed: [] });
    const select = () => card.getByLabelText<HTMLSelectElement>('Project trên trạm');
    await card.findByLabelText('Project trên trạm', undefined, SLOW);
    expect([...select().options].map((o) => o.textContent)).toEqual(['Tạo project mới trên trạm']);
    const id = fakeId('P', 9);
    engine.handle('board.projects', () => ({ items: [{ id, key: 'WS', name: 'web-shop', repoUrl: null }], linkedId: null, suggestedId: id }));
    await user.click(screen.getByRole('button', { name: 'Bảng việc' }));
    await user.click(screen.getByRole('button', { name: 'Projects' }));
    await waitFor(() => expect(select().value).toBe(id));
    expect(card.getByText(/Gợi ý vì cùng địa chỉ repo/)).toBeTruthy();
    expect(sent()).toEqual([]);
  });

  it('quay lại Projects lúc lần đọc trước chưa xong → lần đó vẫn hiện ra, rồi đọc thêm một lần để thấy project vừa tạo', async () => {
    const { engine, card, user } = await open({ listed: [] });
    const names = () => [...card.getByLabelText<HTMLSelectElement>('Project trên trạm').options].map((o) => o.textContent?.split(' ')[0]);
    await card.findByLabelText('Project trên trạm', undefined, SLOW);
    const finish: (() => void)[] = [];
    engine.handle('board.projects', () => {
      const name = `lan-${finish.length + 1}`;
      return new Promise((resolve) => finish.push(() => resolve({ items: [{ id: fakeId('P', 9), key: 'WS', name, repoUrl: null }], linkedId: null, suggestedId: null })));
    });
    const goBack = async () => {
      await user.click(screen.getByRole('button', { name: 'Bảng việc' }));
      await user.click(screen.getByRole('button', { name: 'Projects' }));
    };
    await goBack();
    await waitFor(() => expect(finish).toHaveLength(1));
    await goBack();
    expect(finish).toHaveLength(1);
    finish[0]?.();
    await waitFor(() => expect(names()).toContain('lan-1'));
    await waitFor(() => expect(finish).toHaveLength(2));
    finish[1]?.();
    await waitFor(() => expect(names()).toContain('lan-2'));
  });

  it('không có gợi ý → không chọn thay, nút Ghép tắt', async () => {
    const { card } = await open({ items: [] });
    const select = await card.findByLabelText<HTMLSelectElement>('Project trên trạm', undefined, SLOW);
    expect(select.selectedOptions[0]?.textContent).toBe('Chọn project');
    expect(card.getByRole<HTMLButtonElement>('button', { name: 'Ghép' }).disabled).toBe(true);
  });

  it('chọn project khác repo → hiện địa chỉ từng lựa chọn và cảnh báo trước khi ghép', async () => {
    const listed = [['web', 'https://example.test/web-shop.git'], ['Khác', 'git@example.test:other.git'], ['Trống', null]] as const;
    const { card, user } = await open({ projectId: WEB, listed: listed.map(([name, repoUrl], i) => ({ id: fakeId('P', 5 + i), key: `K${i}`, name, repoUrl })) });
    const select = await card.findByLabelText<HTMLSelectElement>('Project trên trạm', undefined, SLOW);
    const link = () => card.getByRole('button', { name: 'Ghép' });
    const warning = () => document.getElementById(link().getAttribute('aria-describedby') ?? '')?.textContent;
    expect([...select.options].map((o) => o.textContent)).toContain('Khác (K1) · git@example.test:other.git');
    await user.selectOptions(select, fakeId('P', 6));
    expect(warning()).toMatch(/Khác repo: trên trạm là git@example\.test:other\.git, project này là https:/);
    await user.selectOptions(select, fakeId('P', 7));
    expect(warning()).toMatch(/Không so được/);
    await user.selectOptions(select, fakeId('P', 5));
    expect(warning()).toBeUndefined();
  });

  it('mất nối → vẫn thấy đã ghép với gì nhưng không đổi được; nối lại thì đổi được', async () => {
    const { card, station, user } = await open({ projectId: WEB, status: { connection: 'offline' } });
    const unlink = await card.findByRole<HTMLButtonElement>('button', { name: 'Bỏ ghép' }, SLOW);
    expect(unlink.disabled).toBe(true);
    expect(card.getByText(/Đang không nối được với trạm/)).toBeTruthy();
    station.setStatus({ connection: 'online' });
    await waitFor(() => expect(unlink.disabled).toBe(false));
    await user.click(unlink);
    expect(await within(await screen.findByRole('dialog')).findByText(/đang giữ 1 thẻ "Đang làm" của project này/)).toBeTruthy();
  });

  it('chưa nối trạm → chỉ dẫn sang Settings › Trạm', async () => {
    const { card, user, engine } = await open({ status: { connection: 'not_joined' } });
    await user.click(await card.findByRole('button', { name: 'Mở Settings › Trạm' }, SLOW));
    expect(await screen.findByRole('heading', { level: 1, name: 'Trạm' }, SLOW)).toBeTruthy();
    expect(engine.calls.some((c) => c.name === 'board.projects')).toBe(false);
  });

  it('project vừa chọn không còn trên trạm → nói rõ, danh sách mới, bỏ lựa chọn cũ', async () => {
    const { engine, card, user } = await open();
    const select = await card.findByLabelText<HTMLSelectElement>('Project trên trạm', undefined, SLOW);
    const gone = select.value;
    engine.handle('board.linkProject', () => {
      engine.handle('board.projects', () => ({ items: [], linkedId: null, suggestedId: null }));
      throw new ApiFailure(apiError('not_found', 'fake', { reason: 'station_project_not_found' }));
    });
    await user.selectOptions(select, gone);
    await user.click(card.getByRole('button', { name: 'Ghép' }));
    expect((await card.findByRole('alert')).textContent).toMatch(/không còn trên trạm/);
    await waitFor(() => expect(select.value).toBe('new'));
    expect([...select.options].some((o) => o.value === gone)).toBe(false);
  });

  it.each([
    ['limit_reached', /Trạm đã đủ số project/],
    ['project_not_found', /đã bị gỡ khỏi app/],
    ['not_implemented', /Bản app này chưa có phần nối trạm/],
  ])('trạm hay engine từ chối vì %s → có câu riêng, không hiện mã lỗi', async (reason, message) => {
    const { engine, card, user } = await open();
    engine.handle('board.linkProject', () => {
      throw new ApiFailure(apiError(reason === 'limit_reached' ? 'conflict' : 'unsupported', 'fake', { reason }));
    });
    await user.selectOptions(await card.findByLabelText('Project trên trạm', undefined, SLOW), 'new');
    await user.type(card.getByLabelText('Mã project'), '{Enter}');
    expect((await card.findByRole('alert')).textContent).toMatch(message);
  });
});
