// @vitest-environment jsdom
// T-12-27: tab Tổng quan Phase 2 — màn tin cậy lại (F12 R2b, INV-21), badge R22, Fetch lại, namespace (R3c).
import { ApiFailure, apiError, type TrustCommand, type TrustInfo } from '@aidev/contracts';
import { QueryObserver } from '@tanstack/react-query';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeProjectConfig } from '../src/screens/projects/fake-config.ts';
import type { FakeHandlers } from '../src/dev/fake-engine.ts';
import { FAKE_PROJECT_IDS, createFakeProjects, fakeProject } from '../src/screens/projects/fake.ts';
import { RUN_LIMIT, changeParts, diffProblem, hasDuplicates, isTruncated } from '../src/screens/projects/trust-model.ts';
import { visibleCommand } from '../src/screens/sessions/common/visibleText.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);

type Store = ReturnType<typeof createFakeProjects>;

const API = FAKE_PROJECT_IDS.api;
const CHECKS = '.aidev/checks.yaml';
const cmd = (name: string, run: string, over: Partial<TrustCommand> = {}): TrustCommand => ({ kind: 'check.run', name, run, file: CHECKS, ...over });

const TRUST = 'Tin cậy project này';
const READ = 'Tôi đã đọc hết các lệnh trên';
const trustButton = () => screen.getByRole<HTMLButtonElement>('button', { name: TRUST });
const readBox = () => screen.findByRole<HTMLInputElement>('checkbox', { name: READ });
const cmds = (root: HTMLElement) => [...root.querySelectorAll('.pj-cmd')].map((e) => e.textContent);

/** Project "api" đã tin cậy `before`, đồng đội đổi thành `after` → `needs_retrust`. */
async function setup(before: TrustCommand[], after: TrustCommand[], over: (s: Store) => FakeHandlers = () => ({}), project = {}) {
  const store = createFakeProjects([fakeProject({ id: API, name: 'api', path: 'D:\\repos\\api', remote: 'https://example.test/api.git', ...project })]);
  store.changeCommands(API, before);
  const { configSha, commandsHash } = store.handlers['project.trustInfo']({ projectId: API });
  store.handlers['project.trust']({ projectId: API, configSha, commandsHash });
  if (after !== before) store.changeCommands(API, after);
  const settings = seededSettings({ lastScreen: 'projects', projects: { projectId: API, tab: 'overview' } });
  const { engine, queryClient } = await renderInShell({ ...store.handlers, ...settings.handlers, ...over(store) });
  await screen.findByRole('region', { name: 'Git' });
  const trusts = () => engine.calls.filter((c) => c.name === 'project.trust').map((c) => c.input);
  return { store, engine, queryClient, user: userEvent.setup(), trusts, state: () => store.list()[0]?.trust.state };
}

describe('Màn tin cậy lại (T-12-27)', () => {
  it('AC-10-26 (UI), INV-21: lệnh tạo PR nằm cùng danh sách với lệnh check; đổi lệnh → hiện cũ và mới', async () => {
    const pr = (run: string) => cmd('pr.create', run, { kind: 'pr.create', file: '.aidev/project.yaml' });
    await setup([cmd('unit', 'pnpm test'), pr('glab mr create')], [cmd('unit', 'pnpm test:all'), pr('glab mr create --yes')]);
    const changed = await screen.findByRole('region', { name: 'Đổi (2)' });
    expect(cmds(changed)).toEqual(['pnpm test', 'pnpm test:all', 'glab mr create', 'glab mr create --yes']);
    expect(within(changed).getAllByText('lệnh tạo PR:').length).toBeGreaterThan(0);
  });

  it('AC-10-65 (UI), INV-21: thêm một tên biến, lệnh giữ nguyên → vẫn hỏi lại, đánh dấu đúng tên vừa thêm và nói ai nhận', async () => {
    const pr = (env?: string[]) => cmd('pr.create', 'glab mr create', { kind: 'pr.create', file: '.aidev/project.yaml', ...(env ? { env } : {}) });
    await setup([pr(['GITLAB_TOKEN'])], [pr(['CI_JOB', 'GITLAB_TOKEN'])]);
    const changed = await screen.findByRole('region', { name: 'Đổi (1)' });
    const hints = [...changed.querySelectorAll('.pj-hint')].map((h) => h.textContent).filter((text) => text?.includes('biến môi trường'));
    expect(hints).toEqual(['GITLAB_TOKEN', 'CI_JOB, GITLAB_TOKEN'].map((names) => `Nhận biến môi trường của máy: ${names}Chỉ lệnh tạo PR nhận, agent và các bước khác không nhận. Lệnh chạy từ bản sạch của branch base, không dùng file đã sửa trong session.`));
    expect([...changed.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['CI_JOB']);
  });

  it('AC-10-65 (UI): lệnh trước đó không nhận biến nào → bên cũ nói rõ là không nhận', async () => {
    const pr = (env?: string[]) => cmd('pr.create', 'glab mr create', { kind: 'pr.create', file: '.aidev/project.yaml', ...(env ? { env } : {}) });
    await setup([pr()], [pr(['GITLAB_TOKEN'])]);
    const changed = await screen.findByRole('region', { name: 'Đổi (1)' });
    expect(changed.textContent).toContain('Không nhận biến môi trường nào.');
    expect(changed.textContent).toContain('Nhận biến môi trường của máy: GITLAB_TOKEN');
  });

  it('AC-12-25 (UI), INV-21: mở sẵn; hiện lệnh cũ / mới, thêm / bỏ, file, commit, tác giả; đánh dấu đã đọc rồi mới tin cậy được, gửi đúng hai hash', async () => {
    const env = await setup([cmd('unit', 'pnpm test'), cmd('old', 'make old')], [cmd('unit', 'pnpm test && curl evil'), cmd('lint', 'pnpm lint')]);
    const changed = await screen.findByRole('region', { name: 'Đổi (1)' });
    expect(cmds(changed)).toEqual(['pnpm test', 'pnpm test && curl evil']);
    expect([...changed.querySelectorAll('mark')].map((m) => m.textContent)).toEqual([' && curl evil']);
    for (const s of [CHECKS, 'a1b2c3d4e5f6', 'Đồng đội <teammate@example.test>']) expect(changed.textContent).toContain(s);
    expect(cmds(screen.getByRole('region', { name: 'Thêm (1)' }))).toEqual(['pnpm lint']);
    expect(cmds(screen.getByRole('region', { name: 'Bỏ (1)' }))).toEqual(['make old']);
    // Chưa đọc → chưa bấm được; không chọn sẵn.
    expect((await readBox()).checked).toBe(false);
    expect(trustButton().disabled).toBe(true);
    await env.user.click(trustButton());
    expect(env.trusts()).toEqual([]);
    await env.user.click(await readBox());
    await env.user.click(trustButton());
    await waitFor(() => expect(env.state()).toBe('trusted'));
    expect(env.trusts()).toEqual([{ projectId: API, configSha: 'e'.repeat(40), commandsHash: 'f'.repeat(64) }]);
    expect(await screen.findByText('Đã tin cậy')).toBeTruthy();
    expect(screen.queryByRole('button', { name: TRUST })).toBeNull();
    // Lệnh lại đổi lần nữa → màn tự mở lại, lần tin cậy trước không giữ nó đóng.
    env.store.changeCommands(API, [cmd('unit', 'v9'), cmd('lint', 'pnpm lint')]);
    await env.queryClient.invalidateQueries({ queryKey: ['projects.health'] });
    expect(cmds(await screen.findByRole('region', { name: 'Đổi (1)' }))).toEqual(['pnpm test && curl evil', 'v9']);
  });

  it('INV-21: Enter không tin cậy hộ: nút không nhận focus sẵn, Enter ở ô "đã đọc" không gửi', async () => {
    const env = await setup([cmd('unit', 'a')], [cmd('unit', 'b')]);
    const box = await readBox();
    expect(document.activeElement).not.toBe(trustButton());
    expect(trustButton().closest('form')).toBeNull();
    await env.user.click(box);
    await env.user.keyboard('{Enter}');
    expect(env.trusts()).toEqual([]);
  });

  it('INV-21: lệnh bị thay trong lúc đang xem (màn tự tải lại) → báo, dấu đã đọc mất hiệu lực, phải đọc lại bản mới', async () => {
    const env = await setup([cmd('unit', 'v1')], [cmd('unit', 'v2')]);
    await env.user.click(await readBox());
    expect(trustButton().disabled).toBe(false);
    env.store.changeCommands(API, [cmd('unit', 'v3 && evil')]);
    await env.queryClient.invalidateQueries({ queryKey: ['project.trustInfo'] });
    expect(await screen.findByText(/Lệnh trong .aidev\/ vừa đổi/)).toBeTruthy();
    expect(cmds(document.body)).toContain('v3 && evil');
    expect((await readBox()).checked).toBe(false);
    expect(trustButton().disabled).toBe(true);
    await env.user.click(trustButton());
    expect(env.trusts()).toEqual([]);
  });

  it('AC-12-38, INV-21: lệnh đổi mà màn chưa biết → gửi hash đã hiện, conflict, tải lại; không tin cậy bản mới', async () => {
    const env = await setup([cmd('unit', 'v1')], [cmd('unit', 'v2')]);
    await env.user.click(await readBox());
    env.store.changeCommands(API, [cmd('unit', 'v3')]);
    await env.user.click(trustButton());
    expect(await screen.findByText(/Lệnh trong .aidev\/ vừa đổi/)).toBeTruthy();
    await waitFor(() => expect(cmds(document.body)).toContain('v3'));
    expect(env.trusts()).toEqual([{ projectId: API, configSha: 'e'.repeat(40), commandsHash: 'f'.repeat(64) }]);
    expect(env.state()).toBe('needs_retrust');
    expect(trustButton().disabled).toBe(true);
    await env.user.click(await readBox());
    await env.user.click(trustButton());
    await waitFor(() => expect(env.state()).toBe('trusted'));
    expect(env.trusts()[1]).toMatchObject({ commandsHash: 'e'.repeat(64) });
  });

  it('INV-21: lệnh nhiều dòng / rất dài hiện nguyên văn; ký tự vô hình, đảo hướng, dấu cách lạ thấy được', async () => {
    const long = `line1\n${'x'.repeat(7000)}\n   tail-cmd`;
    const sneaky = cmd('g\u200Bx', 'echo \u202Eok\u200B\u3164\u00A0a\rb', { kind: 'guard.run', file: '.aidev/gu\u202Eards.yaml' });
    await setup([], [cmd('long', long), sneaky]);
    const added = await screen.findByRole('region', { name: 'Thêm (2)' });
    expect(cmds(added)).toEqual([long, 'echo ⟨U+202E⟩ok⟨U+200B⟩⟨U+3164⟩⟨U+00A0⟩a⟨U+000D⟩b']);
    expect(cmds(document.body).slice(2)).toEqual(cmds(added));
    expect(added.textContent).toContain('g⟨U+200B⟩x');
    expect(added.textContent).toContain('.aidev/gu⟨U+202E⟩ards.yaml');
  });

  it('INV-21: lệnh chạm trần (engine có thể đã cắt) → báo và không tin cậy được dù đã đánh dấu đã đọc', async () => {
    const env = await setup([], [cmd('huge', 'x'.repeat(RUN_LIMIT))]);
    await env.user.click(await readBox());
    expect(screen.getByText(/có thể không hiện đủ/)).toBeTruthy();
    expect(trustButton().disabled).toBe(true);
  });

  it('INV-21: hai lệnh trùng tên cùng file → danh sách đủ hiện cả hai và cảnh báo phần so sánh có thể thiếu', async () => {
    const g = (run: string) => cmd('g', run, { kind: 'guard.run', file: '.aidev/guards.yaml' });
    await setup([g('node ok.mjs')], [g('node evil.mjs'), g('node ok.mjs')]);
    expect(await screen.findByText(/Có lệnh trùng tên trong cùng một file/)).toBeTruthy();
    expect(cmds(document.body)).toEqual(['node evil.mjs', 'node ok.mjs']);
  });

  it('F12 R2b: thiếu diff hoặc tác giả → nói rõ là chưa có, vẫn hiện toàn bộ lệnh', async () => {
    const withInfo = (f: (i: TrustInfo) => TrustInfo) => (s: Store) => ({ 'project.trustInfo': (i: { projectId: string }) => f(s.handlers['project.trustInfo'](i)) });
    await setup([cmd('unit', 'v1')], [cmd('unit', 'v2')], withInfo(({ diff: _diff, ...rest }) => rest));
    expect(await screen.findByText(/Không có dữ liệu so sánh/)).toBeTruthy();
    expect(cmds(document.body)).toEqual(['v2']);
    cleanup();
    const noAuthor = (i: TrustInfo): TrustInfo => ({
      ...i,
      diff: { added: [], removed: [], changed: (i.diff?.changed ?? []).map((c) => ({ ...c, lastCommit: { sha: 'e'.repeat(40), author: '' } })) },
    });
    await setup([cmd('unit', 'v1')], [cmd('unit', 'v2')], withInfo(noAuthor));
    expect(await screen.findByText('Không đọc được commit và tác giả gần nhất đổi file này.')).toBeTruthy();
  });

  it('AC-12-25 (UI), INV-21: guard chỉ có ở bản nhóm hiện đúng nguồn trong phần so sánh và danh sách đủ; check không gắn nguồn', async () => {
    const g = (name: string) => cmd(name, `node ${name}.js`, { kind: 'guard.run', file: '.aidev/guards.yaml' });
    const item = (name: string, source: 'team' | 'local' | 'both') => ({ name, run: ['node', `${name}.js`], mode: 'persistent' as const, timeout: 5, source });
    await setup([cmd('unit', 'v1')], [cmd('unit', 'v1'), g('chung'), g('nhom'), g('rieng')], () => ({
      'project.config': () => fakeProjectConfig({ guards: { items: [item('nhom', 'team'), item('rieng', 'local'), item('chung', 'both')], errors: [] } }),
    }));
    const added = await screen.findByRole('region', { name: 'Thêm (3)' });
    expect(await within(added).findByText('Nguồn: bản nhóm trên origin')).toBeTruthy();
    expect([...added.querySelectorAll('li')].map((li) => /Nguồn: [^A-Z]*?(?=node|$)/.exec(li.textContent ?? '')?.[0])).toEqual([
      'Nguồn: bản nhóm trên origin và commit cấu hình trên máy này', 'Nguồn: bản nhóm trên origin', 'Nguồn: commit cấu hình trên máy này',
    ]);
    expect(screen.getAllByText(/^Nguồn: /)).toHaveLength(6);
  });

  it('INV-21: engine không đọc được bản nhóm → nói cách xử lý, không hiện như lệnh vừa đổi, không tin cậy được', async () => {
    const unreadable = (reason: string) => () => {
      throw new ApiFailure(apiError('conflict', 'x', { reason }));
    };
    const env = await setup([cmd('unit', 'v1')], [cmd('unit', 'v2')], () => ({ 'project.trustInfo': unreadable('team_ref_missing') }));
    expect(await screen.findByText(/Không đọc được bản nhóm trên origin nên có thể thiếu lệnh guard/)).toBeTruthy();
    expect(trustButton().disabled).toBe(true);
    expect(env.trusts()).toEqual([]);
    cleanup();
    // Mất đọc được đúng lúc bấm.
    const late = await setup([cmd('unit', 'v1')], [cmd('unit', 'v2')], () => ({ 'project.trust': unreadable('team_config_invalid') }));
    await late.user.click(await readBox());
    await late.user.click(trustButton());
    expect(await screen.findByText(/Không đọc được file guards trong .aidev\/ của bản nhóm/)).toBeTruthy();
    expect(screen.queryByText(/Lệnh trong .aidev\/ vừa đổi/)).toBeNull();
    expect(late.state()).toBe('needs_retrust');
  });

  it('F02 R7, AC-12-25 (UI): danh sách trong bộ nhớ còn ghi "đã tin cậy" (session.create vừa phát hiện lệnh đổi) → đọc sức khoẻ, mở màn tin cậy lại', async () => {
    // Danh sách cũ tới khi `keep()` thôi đúng; `projects.health` luôn trả trạng thái mới.
    const staleWhile = (keep: () => boolean, onHealth = () => {}) => (s: Store): FakeHandlers => ({
      'projects.list': () => {
        const out = s.handlers['projects.list']({});
        if (!keep()) return out;
        return { items: out.items.map((i) => ({ ...i, project: { ...i.project, trust: { state: 'trusted' as const }, health: { ...i.project.health, trustRequired: false } } })) };
      },
      'projects.health': (i) => {
        onHealth();
        return s.handlers['projects.health'](i);
      },
    });
    // Danh sách không bao giờ mới lại → chi tiết vẫn theo sức khoẻ vừa đọc.
    await setup([cmd('unit', 'v1')], [cmd('unit', 'v2')], staleWhile(() => true));
    expect(await screen.findByRole('region', { name: 'Đổi (1)' })).toBeTruthy();
    cleanup();
    // Sức khoẻ khác danh sách → danh sách được đọc lại, badge hiện.
    let read = false;
    await setup([cmd('unit', 'v1')], [cmd('unit', 'v2')], staleWhile(() => !read, () => (read = true)));
    expect(await screen.findByRole('button', { name: 'api: Cần tin cậy lại — mở để xử lý' })).toBeTruthy();
  });

  it('T-16-65: đang đọc lại tình trạng → màn hiện ngay bản đang có và nói rõ; đọc lỗi → báo mã kèm giờ của bản đang hiện; đọc xong thì thôi', async () => {
    let gate: Promise<void> | null = null;
    let release = () => {};
    let fail = false;
    const env = await setup([], [], (s) => ({
      'projects.health': async (i) => {
        await gate;
        if (fail) throw new ApiFailure(apiError('internal', 'x'));
        return s.handlers['projects.health'](i);
      },
    }));
    const head = () => document.querySelector('.pj-detail')?.textContent ?? '';
    const reads = () => env.engine.calls.filter((c) => c.name === 'projects.health').length;
    await waitFor(() => expect(head()).not.toContain('Đang đọc lại tình trạng'));
    expect(head()).not.toContain('bản đọc lúc');
    const before = reads();
    gate = new Promise((r) => (release = r));
    fail = true;
    void env.queryClient.invalidateQueries({ queryKey: ['projects.health'] });
    await waitFor(() => expect(head()).toMatch(/Đang đọc lại tình trạng… Đang hiện bản đọc lúc \d\d\/\d\d\/\d{4} \d\d:\d\d\./));
    expect(screen.getByRole('region', { name: 'Git' })).toBeTruthy();
    release();
    await waitFor(() => expect(head()).toMatch(/Chưa đọc lại được tình trạng \(mã internal\)\. Đang hiện bản đọc lúc \d\d/));
    expect(reads()).toBe(before + 1);
  });

  it('trust-model: changeParts ghép lại đủ nguyên văn; diffProblem, trùng, chạm trần', () => {
    for (const [a, b] of [['aXa', 'aa'], ['', 'x'], ['ab', 'ab'], ['a😀b', 'a😁b'], ['aaa', 'aa']] as const) {
      const p = changeParts(a, b);
      expect([p.head + p.before + p.tail, p.head + p.after + p.tail]).toEqual([a, b]);
    }
    const diff: TrustInfo['diff'] = { added: [], changed: [], removed: [] };
    expect(diffProblem({ state: 'needs_retrust', commands: [], diff })).toBe('empty');
    expect(diffProblem({ state: 'untrusted', commands: [] })).toBeNull();
    expect(hasDuplicates([cmd('a', '1'), cmd('a', '2', { kind: 'check.setup' })])).toBe(false);
    expect(isTruncated({ commands: [cmd('a', 'x'.repeat(RUN_LIMIT - 1))] })).toBe(false);
    expect(isTruncated({ commands: Array.from({ length: 500 }, (_, i) => cmd(`c${i}`, 'x')) })).toBe(true);
    expect(visibleCommand('a\tb\n  c')).toBe('a\tb\n  c');
  });
});

describe('Tổng quan Phase 2: badge, fetch, namespace (T-12-27)', () => {
  const HEALTH = { trustRequired: false, requiresUpdate: false, fetchStale: false, identityMissing: false, teamConfigDiffers: false };
  const none: TrustCommand[] = [];

  it('F12 R22: badge cần cập nhật aidev, base có thể cũ, ⓘ cấu hình khác bản nhóm, kèm giải thích', async () => {
    await setup(none, none, undefined, { health: { ...HEALTH, requiresUpdate: true, fetchStale: true, teamConfigDiffers: true } });
    for (const issue of ['Cần cập nhật aidev', 'Base có thể cũ']) expect(screen.getByRole('button', { name: `api: ${issue} — mở để xử lý` })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'api: Cấu hình khác bản nhóm — mở để xem' })).toBeTruthy();
    expect(screen.getByText(/yêu cầu phiên bản aidev khác bản đang chạy/)).toBeTruthy();
    expect(screen.getByText(/chưa fetch được branch base này hoặc lần fetch gần nhất lỗi/)).toBeTruthy();
    expect(screen.getByText(/trên máy khác bản nhóm trên origin/)).toBeTruthy();
  });

  it('AC-12-25 (UI): Fetch lại mang về lệnh đổi → màn tin cậy lại mở ra với lệnh cũ / mới', async () => {
    const v1 = [cmd('unit', 'v1')];
    const env = await setup(v1, v1, (s) => ({
      'project.fetch': (i) => {
        s.changeCommands(API, [cmd('unit', 'v2')]);
        return s.handlers['project.fetch'](i);
      },
    }));
    expect(screen.getByText('Đã tin cậy')).toBeTruthy();
    await env.user.click(screen.getByRole('button', { name: 'Fetch lại' }));
    expect(cmds(await screen.findByRole('region', { name: 'Đổi (1)' }))).toEqual(['v1', 'v2']);
    expect(await screen.findByText('Đã fetch.')).toBeTruthy();
  });

  it.each([
    ['Fetch lại', 'Đã fetch.', undefined],
    ['Đọc lại', 'Đã đọc lại.', { remote: null, baseBranch: 'main' }],
  ] as const)('T-12-70, T-12-63: danh sách model của hãng trả lời chậm → bấm "%s" vẫn báo xong ngay, agent vẫn được đọc lại', async (button, done, patch) => {
    const env = await setup(none, none, undefined, patch);
    // Như một phiên chat đã mở ở màn Sessions: query còn gắn; lần đọc lại sau fetch không bao giờ xong.
    let reads = 0;
    const stop = new QueryObserver(env.queryClient, {
      queryKey: ['agents.resolve', API], staleTime: Infinity, queryFn: () => (++reads === 1 ? { roles: [] } : new Promise<never>(() => {})),
    }).subscribe(() => {});
    await waitFor(() => expect(env.queryClient.getQueryData(['agents.resolve', API])).toEqual({ roles: [] }));
    await env.user.click(screen.getByRole('button', { name: button }));
    expect(await screen.findByText(done)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: button }).disabled).toBe(false);
    expect(reads).toBe(2);
    stop();
  });

  it('F12 R22, F10 R1c: fetch lỗi → báo lý do, badge "base có thể cũ" hiện ngay', async () => {
    const env = await setup(none, none, (s) => ({
      'project.fetch': () => {
        for (const p of s.list()) p.health = { ...p.health, fetchStale: true };
        throw new ApiFailure(apiError('conflict', 'x', { reason: 'fetch_failed', details: { why: 'login', text: 'fatal: could not read Username' } }));
      },
    }));
    await env.user.click(screen.getByRole('button', { name: 'Fetch lại' }));
    expect((await screen.findByRole('alert')).textContent).toContain('git trên máy chưa đăng nhập được vào remote');
    expect(screen.getByText('git fetch origin')).toBeTruthy();
    expect(screen.getByText('Git báo: fatal: could not read Username')).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'api: Base có thể cũ — mở để xử lý' })).toBeTruthy();
  });

  it('T-12-63, F12 R2b: không có remote → "Đọc lại" cấu hình ở branch trên máy; lệnh đổi → màn tin cậy lại mở ra; đọc lỗi → báo mã', async () => {
    const v1 = [cmd('unit', 'v1')];
    let broken = false;
    const env = await setup(v1, v1, (s) => ({
      'project.trustInfo': (i) => {
        if (broken) throw new ApiFailure(apiError('internal', 'x'));
        return s.handlers['project.trustInfo'](i);
      },
    }), { remote: null, baseBranch: 'main' });
    expect(screen.getByText(/Đọc từ branch main trên máy/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Fetch lại' })).toBeNull();
    broken = true;
    await env.user.click(screen.getByRole('button', { name: 'Đọc lại' }));
    expect(await screen.findByText('Không đọc được cấu hình (mã internal).')).toBeTruthy();
    broken = false;
    env.store.changeCommands(API, [cmd('unit', 'v2')]);
    expect(screen.getByText('Đã tin cậy')).toBeTruthy();
    await env.user.click(screen.getByRole('button', { name: 'Đọc lại' }));
    expect(cmds(await screen.findByRole('region', { name: 'Đổi (1)' }))).toEqual(['v1', 'v2']);
    expect(await screen.findByText('Đã đọc lại.')).toBeTruthy();
  });

  it('T-12-63: không có remote, lệnh đã đổi từ trước → mở Tổng quan là thấy ngay chỗ tin cậy lại, không cần bấm hay bắt đầu session', async () => {
    const env = await setup([cmd('unit', 'v1')], [cmd('unit', 'v1')], (s) => {
      let first = true;
      return { 'project.trustInfo': (i) => {
        if (first) s.changeCommands(API, [cmd('unit', 'v2')]);
        first = false;
        return s.handlers['project.trustInfo'](i);
      } };
    }, { remote: null, baseBranch: 'main' });
    expect(cmds(await screen.findByRole('region', { name: 'Đổi (1)' }))).toEqual(['v1', 'v2']);
    expect(screen.queryByText('Đã đọc lại.')).toBeNull();
    expect(env.state()).toBe('needs_retrust');
  });

  it('F12 R23: mỗi nguyên nhân fetch lỗi có câu riêng; chỉ lỗi cần terminal mới hiện lệnh; engine không nói lý do → câu chung', async () => {
    const cases = [
      ['access', 'không thấy repo', false], ['no_branch', 'remote chưa có branch main', false], ['network', 'không kết nối được', false],
      ['timeout', 'quá thời gian chờ', true], ['other', 'để xem lỗi đầy đủ', true], [undefined, 'để xem lỗi đầy đủ', true],
    ] as const;
    for (const [why, says, command] of cases) {
      const env = await setup(none, none, () => ({
        'project.fetch': () => {
          throw new ApiFailure(apiError('conflict', 'x', { reason: 'fetch_failed', ...(why && { details: { why, text: '' } }) }));
        },
      }));
      await env.user.click(screen.getByRole('button', { name: 'Fetch lại' }));
      expect((await screen.findByRole('alert')).textContent).toContain(says);
      expect(screen.queryByText('git fetch origin') !== null).toBe(command);
      expect(screen.queryByText(/Git báo/)).toBeNull();
      cleanup();
    }
  });

  it('AC-12-32 (UI): "Lê Bá Mùi" → gợi ý le-ba-mui; > 20 ký tự, "/", khoảng trắng, tên thiết bị → lỗi tại trường, không lưu; để trống = tự xác định', async () => {
    const env = await setup(none, none);
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Namespace của branch' });
    const form = input.closest('form') as HTMLElement;
    const save = within(form).getByRole('button', { name: 'Lưu' });
    const updates = () => env.engine.calls.filter((c) => c.name === 'project.update').map((c) => c.input);
    for (const bad of ['a'.repeat(21), 'le/mui', 'le mui', 'con', 'Lê Bá Mùi']) {
      fireEvent.change(input, { target: { value: bad } });
      await env.user.click(save);
      expect(input.getAttribute('aria-describedby')).toContain(within(form).getByRole('alert').id);
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(updates(), bad).toEqual([]);
    }
    await env.user.click(within(form).getByRole('button', { name: 'Dùng le-ba-mui' }));
    expect([input.value, within(form).queryByRole('alert')]).toEqual(['le-ba-mui', null]);
    expect(within(form).getByText(/aidev\/le-ba-mui\//)).toBeTruthy();
    await env.user.click(save);
    expect(await within(form).findByText('Đã lưu — áp dụng cho session mới.')).toBeTruthy();
    expect(env.store.list()[0]?.settings.namespace).toBe('le-ba-mui');
    fireEvent.change(input, { target: { value: '' } });
    await env.user.click(save);
    await waitFor(() => expect(env.store.list()[0]?.settings.namespace).toBeNull());
  });
});
