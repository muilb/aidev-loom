// @vitest-environment jsdom
// T-13-15: màn Audit (F13 R5, §5) trên engine giả — project của màn (AC-16-03), thanh lọc, trang + "Tải thêm", dòng event
// (lý do `policy_override`, AC-13-04 phần UI), trạng thái rỗng / lỗi.
import { ApiFailure, apiError, type ApiParsedInput, type AppSettings, type AuditEventView } from '@aidev/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine, type FakeHandlers } from '../src/dev/fake-engine.ts';
import { createFakeAudit, defaultFakeAuditEvents, fakeAuditEvent } from '../src/screens/audit/fake.ts';
import { localDay } from '../src/screens/audit/filter.ts';
import { FAKE_PROJECT_IDS, createFakeProjects } from '../src/screens/projects/fake.ts';
import { createFakeSettings, defaultFakeSettings } from '../src/screens/settings/fake.ts';
import { installDomStubs, renderShellApp } from './shell/helpers.tsx';

const { webShop: WEB, api: API } = FAKE_PROJECT_IDS;
type ListInput = ApiParsedInput<'audit.list'>;

beforeAll(installDomStubs);
afterEach(cleanup);

async function open(opts: { lng?: 'vi' | 'ja'; events?: AuditEventView[]; ui?: Partial<AppSettings['ui']>; over?: FakeHandlers } = {}) {
  const base = defaultFakeSettings();
  const settings = createFakeSettings({ ...base, ui: { ...base.ui, lastScreen: 'audit', selectedProjectId: WEB, ...opts.ui } });
  const audit = createFakeAudit(opts.events);
  const engine = createFakeEngine({ handlers: { ...createFakeProjects().handlers, ...settings.handlers, ...audit.handlers, ...opts.over } });
  await renderShellApp(opts.lng ?? 'vi', { engine });
  const user = userEvent.setup();
  const lastFilter = () => (engine.calls.filter((c) => c.name === 'audit.list').at(-1)?.input as ListInput | undefined)?.filter;
  return {
    engine,
    user,
    lastFilter,
    rows: () => within(screen.getByRole('table')).getAllByRole('row').slice(1),
    select: (name: string, value: string) => user.selectOptions(screen.getByRole('combobox', { name }), value),
  };
}

const cellTexts = (row: HTMLElement) => within(row).getAllByRole('cell').map((c) => c.textContent);

describe('màn Audit (T-13-15)', () => {
  it('AC-16-03: màn theo project đang chọn (web-shop) → audit.list lọc project đó; đổi project ở màn không đổi thanh trạng thái', async () => {
    const t = await open();
    await screen.findByRole('table');
    expect(t.lastFilter()).toEqual({ projectId: WEB });
    // Event không thuộc session nào nhưng có payload.projectId vẫn thuộc project.
    expect(t.rows().map((r) => cellTexts(r)[2])).toEqual(['policy_override', 'check_result', 'session_created', 'policy_override', 'agent_turn', 'session_created', 'project_registered']);
    await t.select('Project của màn này', API);
    await waitFor(() => expect(t.lastFilter()).toEqual({ projectId: API }));
    expect(await screen.findByText('Không có event nào khớp bộ lọc.')).toBeTruthy();
    expect(screen.getByRole('contentinfo').textContent).toContain('web-shop');
  });

  it('AC-13-04 (UI): lọc policy_override → đúng các lần override, mỗi dòng kèm session #seq + tiêu đề và lý do', async () => {
    const t = await open();
    await screen.findByRole('table');
    await t.select('Loại', 'policy_override');
    await waitFor(() => expect(t.rows()).toHaveLength(2));
    expect(t.lastFilter()).toEqual({ projectId: WEB, types: ['policy_override'] });
    const [a, b] = t.rows().map(cellTexts);
    expect(a?.slice(1, 4)).toEqual(['Người dùng', 'policy_override', '#42 Sửa lỗi ABC-123 Chỉ session này']);
    expect(a?.[4]).toMatch(/^Lý do: “?cần sửa workflow CI theo ticket 123/);
    expect(b?.[4]).toMatch(/ticket 120/);
    // JSON của payload chỉ dựng khi mở (AC-16-10: `<pre>` ẩn vẫn lấn ra ngoài cửa sổ).
    const row = t.rows()[0] as HTMLElement;
    expect(row.querySelector('pre')).toBeNull();
    await t.user.click(within(row).getByText(/^approvalId=a2/));
    await waitFor(() => expect(row.querySelector('pre')?.textContent).toContain('"checkedSha": "beef002"'));
  });

  it('F13 R5: có event mới lúc ở màn khác, hay lúc xem báo cáo usage → quay lại danh sách thì thấy, mỗi lần đọc đúng một lượt', async () => {
    let events = [fakeAuditEvent(1, 'project_registered', 'user', { projectId: WEB }, null)];
    const t = await open({ over: { 'audit.list': (input) => createFakeAudit(events).handlers['audit.list'](input) } });
    await screen.findByRole('table');
    const reads = () => t.engine.calls.filter((c) => c.name === 'audit.list').length;
    const more = (id: number) => (events = [...events, fakeAuditEvent(id, 'project_registered', 'user', { projectId: WEB }, null)]);
    const nav = within(screen.getByRole('navigation'));
    expect(reads()).toBe(1);
    await t.user.click(nav.getByRole('button', { name: 'Projects' }));
    more(2);
    expect(reads()).toBe(1);
    await t.user.click(nav.getByRole('button', { name: 'Audit' }));
    await waitFor(() => expect(t.rows()).toHaveLength(2));
    expect(reads()).toBe(2);
    await t.user.click(screen.getByRole('button', { name: 'Báo cáo usage' }));
    more(3);
    await t.user.click(screen.getByRole('button', { name: 'Danh sách event' }));
    await waitFor(() => expect(t.rows()).toHaveLength(3));
    expect(reads()).toBe(3);
  });

  it('AC-16-10: tóm tắt payload dài (đường dẫn, sha) rút gọn bằng chữ còn ≤ 40 ký tự để nằm một dòng; mở ra vẫn thấy JSON đủ', async () => {
    const path = `C:\\Users\\dev\\AppData\\Local\\Temp\\aidev p1 home\\${'x'.repeat(80)}`;
    const t = await open({ events: [fakeAuditEvent(1, 'project_registered', 'user', { projectId: WEB, path, configSha: 'a'.repeat(40) }, null)] });
    await screen.findByRole('table');
    const row = t.rows()[0] as HTMLElement;
    const summary = row.querySelector('summary') as HTMLElement;
    expect(summary.textContent).toHaveLength(40);
    expect(summary.textContent).toMatch(/^projectId=.*…$/);
    await t.user.click(summary);
    await waitFor(() => expect(JSON.parse(row.querySelector('pre')?.textContent ?? '{}')).toEqual({ projectId: WEB, path, configSha: 'a'.repeat(40) }));
  });

  it('T-12-77: event bị rút gọn → dòng tóm tắt nói số mục chưa ghi, tới 999 mục; event cũ không có trường này vẫn hiện', async () => {
    // Khoá theo thứ tự chữ cái như payload engine ghi (`canonical`).
    const cmd = (n: number) => Array.from({ length: n }, () => ({}));
    const t = await open({
      events: [
        fakeAuditEvent(1, 'trust_required', 'system', { added: cmd(3), changed: [], projectId: WEB, removed: [] }, null),
        fakeAuditEvent(2, 'trust_required', 'system', { added: cmd(40), changed: cmd(20), omitted: 999, projectId: WEB, removed: cmd(40) }, null),
        fakeAuditEvent(3, 'base_conflict', 'system', { aheadBy: 1000, files: cmd(250), omitted: 250 }, { id: '01JF0000000000000000000001', seq: 1, title: 's', projectId: WEB }),
      ],
    });
    await screen.findByRole('table');
    const texts = t.rows().map((r) => r.textContent ?? '');
    expect(texts[0]).toContain('omitted=250');
    expect(texts[1]).toContain('omitted=999');
    expect(texts[2]).toContain('added=[3]');
    expect(texts[2]).not.toContain('omitted');
  });

  it('F13 R5: lọc actor, nhóm decision_*, khoảng ngày (ngày địa phương, tính cả hai đầu); "Xoá bộ lọc" về mặc định', async () => {
    const t = await open();
    await screen.findByRole('table');
    await t.select('Actor', 'agent');
    await waitFor(() => expect(t.rows().map((r) => cellTexts(r)[1])).toEqual(['agent:coder']));
    expect(t.lastFilter()).toEqual({ projectId: WEB, actor: 'agent' });
    await t.select('Loại', 'decision');
    await waitFor(() => expect(t.lastFilter()).toEqual({ projectId: WEB, actor: 'agent', types: ['decision_made', 'decision_escalated'] }));
    await t.user.click(screen.getByRole('button', { name: 'Xoá bộ lọc' }));
    await waitFor(() => expect(t.lastFilter()).toEqual({ projectId: WEB }));
    await t.user.type(screen.getByLabelText('Từ ngày'), '2026-12-01');
    await t.user.type(screen.getByLabelText('đến ngày'), '2026-12-08');
    await waitFor(() => expect(t.lastFilter()).toEqual({ projectId: WEB, from: new Date(2026, 11, 1).getTime(), to: new Date(2026, 11, 9).getTime() - 1 }));
    expect(screen.queryByRole('button', { name: 'Xoá bộ lọc' })).toBeTruthy();
  });

  it('F13 R5: khoảng ngày ngược → báo lỗi, không gọi engine với bộ lọc sai', async () => {
    const t = await open();
    await screen.findByRole('table');
    await t.user.type(screen.getByLabelText('Từ ngày'), '2026-12-09');
    await t.user.type(screen.getByLabelText('đến ngày'), '2026-12-08');
    expect((await screen.findByRole('alert')).textContent).toBe('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.');
    expect(screen.getByLabelText('đến ngày').getAttribute('aria-invalid')).toBe('true');
    expect(screen.queryByRole('table')).toBeNull();
    expect(t.engine.calls.filter((c) => c.name === 'audit.list').map((c) => (c.input as ListInput).filter).filter((f: ListInput['filter']) => f.from !== undefined && f.to !== undefined)).toEqual([]);
  });

  it('F13 R5: "Mọi project" bỏ lọc project (thấy event không thuộc project); "Chỉ session này" lọc theo session, bỏ được', async () => {
    const t = await open();
    await screen.findByRole('table');
    await t.user.click(screen.getByRole('checkbox', { name: 'Mọi project' }));
    await waitFor(() => expect(t.rows()).toHaveLength(8));
    expect(t.lastFilter()).toEqual({});
    const settingsRow = t.rows().find((r) => cellTexts(r)[2] === 'settings_changed');
    expect(settingsRow && cellTexts(settingsRow)[3]).toBe('—');
    await t.user.click(screen.getAllByRole('button', { name: 'Chỉ xem event của session #37' })[0] as HTMLElement);
    await waitFor(() => expect(t.rows()).toHaveLength(3));
    expect(t.lastFilter()).toEqual({ sessionId: '01JC0000000000000000000037' });
    expect(screen.getByRole('group', { name: 'Bộ lọc' }).textContent).toContain('Session #37 Thêm validate email');
    await t.user.click(screen.getByRole('button', { name: 'Bỏ lọc session' }));
    await waitFor(() => expect(t.rows()).toHaveLength(8));
  });

  it('INV-11: trang 50 event, "Tải thêm" lấy trang cũ hơn bằng cursor; hết trang thì mất nút', async () => {
    const s = { id: '01JC0000000000000000000099', seq: 9, title: 'Dài', projectId: WEB };
    const events = Array.from({ length: 60 }, (_, i) => fakeAuditEvent(i + 1, 'agent_turn', 'agent:coder', { turn: i + 1 }, s));
    const t = await open({ events });
    await screen.findByRole('table');
    expect(t.rows()).toHaveLength(50);
    await t.user.click(screen.getByRole('button', { name: 'Tải thêm' }));
    await waitFor(() => expect(t.rows()).toHaveLength(60));
    expect((t.engine.calls.filter((c) => c.name === 'audit.list').at(-1)?.input as ListInput).cursor).toBe('11');
    expect(screen.queryByRole('button', { name: 'Tải thêm' })).toBeNull();
  });

  it('F13 R5: lỗi tải → báo mã lỗi, "Thử lại" tải lại được; chữ của repo hiện như dữ liệu (ký tự ẩn thấy được)', async () => {
    let fail = true;
    const ok = createFakeAudit([fakeAuditEvent(1, 'policy_override', 'user', { reason: 'lý do\u202e đủ dài' }, { id: '01JC0000000000000000000001', seq: 1, title: 'a\u202eb', projectId: WEB })]).handlers['audit.list'];
    const t = await open({
      over: {
        'audit.list': (input) => {
          if (fail) throw new ApiFailure(apiError('internal', 'x'));
          return ok(input);
        },
      },
    });
    expect((await screen.findByRole('alert')).textContent).toContain('Không tải được danh sách event (internal).');
    fail = false;
    await t.user.click(screen.getByRole('button', { name: 'Thử lại' }));
    await screen.findByRole('table');
    expect(cellTexts(t.rows()[0] as HTMLElement)[3]).toContain('#1 a⟨U+202E⟩b');
    expect(within(t.rows()[0] as HTMLElement).getByText(/^Lý do:/).textContent).toBe('Lý do: lý do⟨U+202E⟩ đủ dài');
  });

  it('F12 R13: tiếng Nhật đủ chuỗi (thanh lọc, cột, actor, lý do)', async () => {
    const t = await open({ lng: 'ja' });
    await screen.findByRole('table');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('監査');
    expect(screen.getByRole('checkbox', { name: 'すべてのプロジェクト' })).toBeTruthy();
    expect(within(screen.getByRole('table')).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['日時', '実行者', '種類', 'セッション', '詳細']);
    await t.select('種類', 'policy_override');
    await waitFor(() => expect(t.rows()).toHaveLength(2));
    expect(cellTexts(t.rows()[0] as HTMLElement)[4]).toMatch(/^理由：/);
  });

  it('localDay: ngày sai dạng → undefined; cuối ngày = 00:00 hôm sau − 1 ms', () => {
    expect(localDay('')).toBeUndefined();
    expect(localDay('2026-13-40x')).toBeUndefined();
    expect(localDay('2026-12-08', true)).toBe(new Date(2026, 11, 9).getTime() - 1);
    expect(defaultFakeAuditEvents()).toHaveLength(8);
  });
});
