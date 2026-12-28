// @vitest-environment jsdom
// T-16-30: AC-16-03 với màn Memory thật trong app thật (engine giả của `vite dev`): chọn session của `web-shop` trong cây →
// project đang chọn là `web-shop`; mở Memory → kho của `web-shop`; đổi project trong màn Memory → kho của project kia, thanh
// trạng thái vẫn là `web-shop` (F16 R5). Không mock màn nào; chỉ thêm kho memory tối thiểu cho `api` để hai kho khác nhau.
import type { ApiParsedInput } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createDevEngine } from '../src/dev/fake-engine.ts';
import { createFakeMemory, defaultFakeMemoryStores, fakeMemoryUnit } from '../src/screens/memory/fake.ts';
import { FAKE_PROJECT_IDS } from '../src/screens/projects/fake.ts';
import { installFakeLayout } from '../src/screens/sessions/test-utils.tsx';
import { SAVE_DEBOUNCE_MS } from '../src/shell/PersistedShell.tsx';
import { installDomStubs, renderShellApp } from './shell/helpers.tsx';

const { webShop: WEB, api: API } = FAKE_PROJECT_IDS;
const WEB_TITLES = ['Lỗi API trả {code, message}', 'Xác thực (MOC)', 'Refresh token phải đi qua TokenService', 'Giỏ hàng lưu ở localStorage', 'Chạy test nhanh'];

beforeAll(() => {
  installDomStubs();
  installFakeLayout(); // cây session ảo hoá cần kích thước khung (jsdom không bố cục)
});
afterEach(cleanup);

async function open() {
  const engine = createDevEngine();
  const stores = { ...defaultFakeMemoryStores(), [API]: { units: [fakeMemoryUnit('rate-limit', { title: 'API giới hạn 100 request/phút', tags: ['api'] })], issues: [] } };
  const memory = createFakeMemory({ stores }).handlers;
  engine.handle('memory.list', memory['memory.list']);
  engine.handle('memory.get', memory['memory.get']);
  engine.handle('memory.lint', memory['memory.lint']);
  // Trước đó đang chọn `api` (để thấy chọn session thật sự đổi project đang chọn).
  await engine.call('settings.update', { ui: { selectedProjectId: API } });
  await renderShellApp('vi', { engine });
  const bar = () => within(screen.getByRole('contentinfo'));
  return {
    engine,
    user: userEvent.setup(),
    bar,
    /** Mục project đang chọn ở thanh trạng thái (tên · branch …). */
    barProject: () => bar().getByRole('button', { name: /^(web-shop|api) · / }).textContent,
    lists: () => engine.calls.filter((c) => c.name === 'memory.list').map((c) => c.input as ApiParsedInput<'memory.list'>),
    titles: async () => {
      const list = await screen.findByRole('list', { name: 'Mục memory' }, { timeout: 5000 });
      return within(list).getAllByRole('button').map((b) => b.querySelector('.mm-item-title bdi')?.textContent);
    },
    settingsUi: async () => (await engine.call('settings.get', {})).ui,
  };
}

describe('Memory theo project của session (T-16-30)', () => {
  it('AC-16-03: chọn session của web-shop rồi mở Memory → kho web-shop; đổi project trong Memory → thanh trạng thái vẫn web-shop', async () => {
    const t = await open();
    await waitFor(() => expect(t.barProject()).toMatch(/^api · /));

    await t.user.click(await screen.findByRole('treeitem', { name: /Thêm validate email/ }, { timeout: 5000 }));
    await waitFor(() => expect(t.barProject()).toMatch(/^web-shop · /));

    await t.user.click(screen.getByRole('button', { name: 'Memory' }));
    expect(await t.titles()).toEqual(WEB_TITLES);
    expect(t.lists().map((i) => i.projectId)).toEqual([WEB]);
    const combo = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Project của màn này' });
    expect(combo.selectedOptions[0]?.text).toBe('Theo project đang chọn (web-shop)');

    await t.user.selectOptions(combo, await within(combo).findByRole('option', { name: 'api' }));
    await waitFor(async () => expect(await t.titles()).toEqual(['API giới hạn 100 request/phút']));
    expect(t.lists().at(-1)?.projectId).toBe(API);
    expect(t.barProject()).toMatch(/^web-shop · /);

    // Về Sessions: project đang chọn vẫn là web-shop; lựa chọn riêng của Memory được lưu, không ghi đè project đang chọn.
    await t.user.click(screen.getByRole('button', { name: 'Sessions' }));
    expect(t.barProject()).toMatch(/^web-shop · /);
    await act(() => new Promise((r) => setTimeout(r, SAVE_DEBOUNCE_MS + 100)));
    expect(await t.settingsUi()).toMatchObject({ selectedProjectId: WEB, memory: { projectId: API } });
  }, 20_000);
});
