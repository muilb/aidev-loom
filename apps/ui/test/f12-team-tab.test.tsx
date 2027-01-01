// @vitest-environment jsdom
// T-12-28: tab Ràng buộc nhóm và nhãn "nhóm quy định" dùng chung (F12 R2c, AC-12-26, AC-12-27) trên engine giả, trong khung thật.
import { ApiFailure, apiError, type Project, type ProjectConfigOutput, type TeamConstraints } from '@aidev/contracts';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';
import type { FakeHandlers } from '../src/dev/fake-engine.ts';
import { createI18n } from '../src/i18n/i18n.ts';
import { createFakeProjectConfig, fakeProjectConfig, type FakeConfigSeed } from '../src/screens/projects/fake-config.ts';
import { FAKE_PROJECT_IDS, createFakeProjects, fakeProject } from '../src/screens/projects/fake.ts';
import { TeamLocked, isTeamLocked } from '../src/screens/projects/TeamLocked.tsx';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);

const ID = FAKE_PROJECT_IDS.webShop;
const SHA = 'abcdef0123456789'.padEnd(40, '0');
const HEALTH = { trustRequired: false, requiresUpdate: false, fetchStale: false, identityMissing: false, teamConfigDiffers: false };

async function open(config: FakeConfigSeed = {}, project: Partial<Project> = {}, over: FakeHandlers = {}) {
  const store = createFakeProjects([
    fakeProject({ id: ID, name: 'web-shop', path: 'D:\\repos\\web shop', remote: 'https://example.test/web-shop.git', ...project }),
    fakeProject({ id: FAKE_PROJECT_IDS.api, name: 'api', path: 'D:\\repos\\api' }),
  ]);
  const settings = seededSettings({ lastScreen: 'projects', projects: { projectId: ID, tab: 'team' } });
  const env = await renderInShell({ ...store.handlers, ...settings.handlers, ...createFakeProjectConfig(config).handlers, ...over });
  const panel = await screen.findByRole('tabpanel', { name: 'Ràng buộc nhóm' });
  await waitFor(() => expect(within(panel).queryByRole('status')).toBeNull());
  const rows = () => within(panel).queryAllByRole('row').slice(1).map((r) => [...r.querySelectorAll('th, td')].map((c) => c.textContent));
  return { ...env, panel, rows, user: userEvent.setup() };
}

describe('Tab Ràng buộc nhóm (T-12-28)', () => {
  it('AC-12-26 (UI): hiện đủ mục đang áp kèm nguồn từng mục và commit bản nhóm; chỉ xem', async () => {
    const env = await open({
      team: {
        requires: { range: '>=2.1', satisfied: true },
        restrict: { decisions: 'deny', providers: ['claude', 'codex'], minReadScope: 'worktree', allowUnscopedProviders: false, memoryProposals: 'deny' },
        source: { requires: 'team', decisions: 'team', providers: 'both', minReadScope: 'local', allowUnscopedProviders: 'team', memoryProposals: 'local' },
        teamConfigSha: SHA,
      },
    });
    expect(env.rows()).toEqual([
      ['Phiên bản aidev', 'Cần >=2.1.', 'Bản nhóm'],
      ['Jev', 'Không bật được Jev cho project này.', 'Bản nhóm'],
      ['Provider', 'Chỉ dùng được: claude, codex.', 'Cả hai'],
      ['Phạm vi đọc', 'Chỉ trong worktree; không đặt rộng hơn được.', 'Bản trên máy'],
      ['Provider không ép được phạm vi đọc', 'Không cho dùng.', 'Bản nhóm'],
      ['Đề xuất memory', 'Không đề xuất memory từ session; vẫn đọc memory đã có.', 'Bản trên máy'],
    ]);
    expect(env.panel.textContent).toContain('abcdef012345');
    expect(env.panel.querySelectorAll('button, input, select, textarea')).toHaveLength(0);
    expect(within(env.panel).queryByRole('note')).toBeNull();
  });

  it('F12 R2c: chỉ hiện mục đang áp; danh sách provider rỗng (hai bản không giao nhau) → nói không provider nào dùng được', async () => {
    const env = await open({ team: { restrict: { providers: [] }, source: { providers: 'both' }, teamConfigSha: SHA } });
    expect(env.rows()).toEqual([['Provider', expect.stringContaining('Không provider nào được dùng'), 'Cả hai']]);
  });

  it('F12 R2c: không có ràng buộc → nói rõ; có remote mà không đọc được bản nhóm → không kết luận là không có; không remote → không cảnh báo', async () => {
    const none = await open({ team: { teamConfigSha: SHA } });
    expect(within(none.panel).getByText('Không có ràng buộc nào đang áp.')).toBeTruthy();
    cleanup();
    const unknown = await open();
    expect(within(unknown.panel).getByRole('note').textContent).toContain('chưa biết nhóm quy định gì');
    expect(within(unknown.panel).queryByText('Không có ràng buộc nào đang áp.')).toBeNull();
    cleanup();
    const local = await open({}, { remote: null });
    expect(within(local.panel).queryByRole('note')).toBeNull();
    expect(within(local.panel).getByText('Không có ràng buộc nào đang áp.')).toBeTruthy();
  });

  it('T-12-81: project.yaml hỏng → nói đúng file, đúng bản và phải làm gì, không kết luận là không có ràng buộc; lỗi của file khác không hiện ở đây', async () => {
    const broken = (source: 'team' | 'local', file: string, reason: 'invalid' | 'unsupported_major' | 'team_ref_missing') => ({ source, file, reason, message: 'chi tiết của engine' });
    const env = await open({ team: { teamConfigSha: SHA }, problems: [broken('team', '.aidev/project.yaml', 'invalid'), broken('team', '.aidev/project.yaml', 'invalid'), broken('local', '.aidev/project.yaml', 'invalid'), broken('local', '.aidev/project.yml', 'unsupported_major'), broken('team', '.aidev/policy.yaml', 'invalid')] });
    expect(within(env.panel).getAllByRole('alert').map((a) => a.textContent)).toEqual([
      '.aidev/project.yaml (bản nhóm) sai định dạng nên app chưa biết nhóm quy định gì. Chưa tạo được session cho tới khi sửa file này trên origin rồi bấm Fetch lại ở tab Tổng quan.',
      '.aidev/project.yaml (bản trên máy) sai định dạng nên app chưa biết nhóm quy định gì. Chưa tạo được session cho tới khi sửa file này rồi commit vào branch base.',
      '.aidev/project.yml (bản trên máy) cần bản aidev mới hơn. Chưa tạo được session cho tới khi cập nhật aidev.',
    ]);
    expect(within(env.panel).queryByText('Không có ràng buộc nào đang áp.')).toBeNull();
    await act(() => env.i18n.changeLanguage('ja'));
    expect(within(env.panel).getAllByRole('alert')[0]?.textContent).toBe('.aidev/project.yaml（チーム版）の形式が正しくないため、チームの規定を確認できません。origin でこのファイルを修正し、「概要」タブで fetch し直すまでセッションを作成できません。');
    cleanup();
    // Mất branch base trên origin không phải lỗi của file: chỉ có câu "chưa biết nhóm quy định gì" của tab.
    const gone = await open({ problems: [broken('team', '.aidev/project.yaml', 'team_ref_missing')] });
    expect(within(gone.panel).queryByRole('alert')).toBeNull();
    expect(within(gone.panel).getByRole('note').textContent).toContain('Không đọc được bản nhóm trên origin');
  });

  it('T-12-81: sửa file xong thì câu lỗi tự hết, không phải mở lại màn; hết lỗi thì thôi đọc lại', async () => {
    const seed: FakeConfigSeed = { team: { teamConfigSha: SHA }, problems: [{ source: 'local', file: '.aidev/project.yaml', reason: 'invalid', message: 'x' }] };
    let reads = 0;
    const env = await open({}, {}, { 'project.config': () => (reads++, fakeProjectConfig(seed)) });
    expect(within(env.panel).getByRole('alert')).toBeTruthy();
    seed.problems = [];
    await waitFor(() => expect(within(env.panel).queryByRole('alert')).toBeNull(), { timeout: 8_000 });
    expect(within(env.panel).getByText('Không có ràng buộc nào đang áp.')).toBeTruthy();
    const after = reads;
    await new Promise((r) => setTimeout(r, 5_500));
    expect(reads).toBe(after);
  }, 20_000);

  it('AC-12-27 (UI): requires ">=99.0" không thoả → banner cần cập nhật aidev và dải cần có; project khác không có banner', async () => {
    const env = await open(
      { team: { requires: { range: '>=99.0', satisfied: false }, source: { requires: 'team' }, teamConfigSha: SHA } },
      { health: { ...HEALTH, requiresUpdate: true } },
    );
    expect(env.rows()[0]?.[1]).toBe('Cần >=99.0.Bản aidev đang chạy không thoả. Chưa tạo được session cho project này tới khi cập nhật aidev.');
    const banner = /yêu cầu phiên bản aidev khác bản đang chạy/;
    expect(screen.getByText(banner)).toBeTruthy();
    await env.user.click(screen.getByRole('button', { name: /^api/ }));
    await screen.findByRole('heading', { name: 'api' });
    expect(screen.queryByText(banner)).toBeNull();
  });

  it('AC-12-13, F12 R2c: project.yaml chưa commit → cảnh báo chưa có hiệu lực; đọc lỗi → báo, không hiện "không có ràng buộc"; NFR-10 đổi JA ngay', async () => {
    const env = await open({ team: { teamConfigSha: SHA }, files: [{ path: '.aidev/project.yaml', uncommitted: true }] });
    expect(within(env.panel).getByRole('note').textContent).toContain('.aidev/project.yaml');
    await act(() => env.i18n.changeLanguage('ja'));
    expect(screen.getByText('適用中の制約はありません。')).toBeTruthy();
    cleanup();
    const failed = await open({}, {}, {
      'project.config': () => {
        throw new ApiFailure(apiError('internal', 'x'));
      },
    });
    expect(within(failed.panel).getByRole('alert').textContent).toContain('internal');
    expect(within(failed.panel).queryByText('Không có ràng buộc nào đang áp.')).toBeNull();
  });
});

describe('Nhãn "nhóm quy định" dùng chung (T-12-28)', () => {
  it('AC-12-26 (UI): mục bị ràng buộc → nhãn + nguồn + câu riêng; mục khác → không hiện gì, không khoá', () => {
    const team: TeamConstraints = { requires: null, restrict: { decisions: 'deny', allowUnscopedProviders: false }, source: { decisions: 'team' }, teamConfigSha: SHA };
    render(
      <I18nextProvider i18n={createI18n('vi')}>
        <TeamLocked config={{ teamConstraints: team }} item="decisions">
          câu riêng
        </TeamLocked>
        <TeamLocked config={{ teamConstraints: team }} item="minReadScope" />
        <TeamLocked config={{ teamConstraints: team }} item="providers" />
      </I18nextProvider>,
    );
    const notes = screen.getAllByRole('note').map((n) => n.textContent);
    expect(notes).toHaveLength(1);
    for (const part of ['Nhóm quy định.', 'bản nhóm trên origin', 'câu riêng']) expect(notes[0]).toContain(part);
    expect((['decisions', 'allowUnscopedProviders', 'minReadScope', 'providers', 'memoryProposals'] as const).map((k) => isTeamLocked(team, k))).toEqual([true, true, false, false, false]);
  });

  const of = (...files: [source: 'team' | 'local', path: string][]) => files.map(([source, path]) => ({ source, path }));
  const shown = (source: 'team' | 'local' | 'both' | undefined, configFiles?: ProjectConfigOutput['configFiles'], lng: 'vi' | 'ja' = 'vi') => {
    const teamConstraints: TeamConstraints = { requires: null, restrict: { decisions: 'deny' }, source: source ? { decisions: source } : {}, teamConfigSha: SHA };
    render(
      <I18nextProvider i18n={createI18n(lng)}>
        <TeamLocked config={{ teamConstraints, ...(configFiles ? { configFiles } : {}) }} item="decisions" />
      </I18nextProvider>,
    );
    const text = screen.getByRole('note').textContent.trim();
    cleanup();
    return text.replace(/^(Nhóm quy định\.|チームの規定です。) /, '');
  };

  it('AC-12-26, AC-12-54: biết file nào đang dùng thì ghi đúng tên, kể cả đuôi `.yml`; hai bản khác tên thì ghi đủ hai tên', () => {
    const [yaml, yml] = ['.aidev/project.yaml', '.aidev/project.yml'];
    const mixed = of(['local', '.aidev/guards.yaml'], ['local', yaml], ['team', yml], ['team', '.aidev/policy.yml']);
    expect(shown('team', mixed)).toBe('Khai trong .aidev/project.yml của bản nhóm trên origin; muốn đổi thì sửa file đó.');
    expect(shown('local', mixed)).toBe('Khai trong .aidev/project.yaml ở commit cấu hình trên máy này; muốn đổi thì sửa file đó.');
    expect(shown('both', of(['local', yml], ['team', yml]))).toBe('Khai trong .aidev/project.yml (bản nhóm và bản trên máy); muốn đổi thì sửa file đó.');
    expect(shown('both', mixed)).toBe('Khai trong .aidev/project.yml (bản nhóm) và .aidev/project.yaml (bản trên máy); muốn đổi thì sửa cả hai file.');
    expect(shown('both', mixed, 'ja')).toMatch(/^\.aidev\/project\.yml（チーム版）と \.aidev\/project\.yaml（/);
    expect(shown('team', mixed, 'ja')).toContain('チーム版の .aidev/project.yml で');
  });

  it('F12 R2c: chưa biết tên file (engine chưa điền, hay thiếu một bản) → câu chung, không đoán đuôi', () => {
    for (const source of ['team', 'local', 'both', undefined] as const) for (const lng of ['vi', 'ja'] as const) expect(shown(source, undefined, lng)).not.toMatch(/\.ya?ml|\{\{/);
    expect(shown('team')).toBe('Khai trong file project trong .aidev/ của bản nhóm trên origin; muốn đổi thì sửa file đó.');
    expect(shown('team', of(['local', '.aidev/project.yaml']))).toBe(shown('team'));
    expect(shown('both', of(['team', '.aidev/project.yml']))).toBe(shown('both'));
  });
});
