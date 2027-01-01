// @vitest-environment jsdom
// Tên file cấu hình đang dùng ở các tab của project (02 §3.9; F12 R2, AC-12-54; T-05-67), trong khung thật với engine giả.
import type { ProjectConfigOutput } from '@aidev/contracts';
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { FAKE_CHECKS, FAKE_CHECKS_MISSING, createFakeChecks } from '../src/screens/projects/fake-checks.ts';
import { createFakeProjectConfig, type FakeConfigSeed } from '../src/screens/projects/fake-config.ts';
import { FAKE_PROJECT_IDS, createFakeProjects } from '../src/screens/projects/fake.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);
const { webShop: WEB } = FAKE_PROJECT_IDS;

async function open(tab: 'security' | 'checks' | 'team', config: FakeConfigSeed, { lng = 'vi', over = {} }: { lng?: 'vi' | 'ja'; over?: object } = {}) {
  const settings = seededSettings({ lastScreen: 'projects', selectedProjectId: WEB, projects: { projectId: WEB, tab } }, lng);
  await renderInShell({ ...createFakeProjects().handlers, ...settings.handlers, ...createFakeProjectConfig(config).handlers, ...over }, lng);
  return screen.findByRole('tabpanel');
}
const notes = (at: HTMLElement) => within(at).queryAllByRole('note').map((n) => n.textContent);
const use = (path: string, source: 'team' | 'local', ignored?: string): NonNullable<ProjectConfigOutput['configFiles']>[number] => ({ path, source, ...(ignored ? { ignored } : {}) });

it('AC-12-54: repo dùng `.yml` → tab Bảo mật và tab Ràng buộc nhóm ghi đúng tên đó, kể cả file chưa commit', async () => {
  const files = [use('.aidev/guards.yml', 'local'), use('.aidev/policy.yml', 'local'), use('.aidev/project.yml', 'team')];
  const security = await open('security', { configFiles: files, files: [{ path: '.aidev/guards.yml', uncommitted: true }, { path: '.aidev/policy.yml', uncommitted: false }] });
  const guards = await within(security).findByRole('region', { name: 'Guard của project' });
  expect(guards.textContent).toContain('.aidev/guards.yml');
  expect(notes(guards)).toEqual([expect.stringContaining('.aidev/guards.yml')]);
  expect(within(security).getByText('Project có .aidev/policy.yml.')).toBeTruthy();
  expect(security.textContent).not.toMatch(/guards\.yaml|policy\.yaml/);
  cleanup();
  const team = await open('team', { configFiles: files, team: { teamConfigSha: 'b'.repeat(40) } });
  await within(team).findByText(/^Ràng buộc đang áp cho project, khai trong \.aidev\/project\.yml\./);
});

it('AC-12-54: có cả hai đuôi → nêu hai tên và nói đang dùng file nào; hai bản như nhau nói một lần, chỉ bản nhóm có thì ghi bản nhóm; JA', async () => {
  const both = (source: 'team' | 'local') => use('.aidev/guards.yaml', source, '.aidev/guards.yml');
  const line = '.aidev/guards.yml: Trùng tên với guards.yaml. App đang dùng guards.yaml.';
  const shown = async (configFiles: FakeConfigSeed['configFiles'] & object, lng: 'vi' | 'ja' = 'vi') => {
    const at = await open('security', { configFiles }, { lng });
    await within(at).findAllByRole('note');
    const out = notes(at).filter((n) => n?.includes('guards'));
    cleanup();
    return out;
  };
  expect(await shown([both('local')])).toEqual([line]);
  expect(await shown([both('local'), both('team')])).toEqual([line]);
  expect(await shown([use('.aidev/guards.yaml', 'local'), both('team')])).toEqual([line.replace('.yml', '.yml (Bản nhóm)')]);
  expect((await shown([both('local')], 'ja'))[0]).toContain('guards.yaml');
});

it('AC-12-55: thư mục repo có `checks.yml` chưa commit → ba việc còn lại và câu trống nêu đúng tên file đó', async () => {
  const at = await open('checks', {}, { over: createFakeChecks({ checks: () => ({ ...FAKE_CHECKS_MISSING, inWorkdir: true, workdirFile: '.aidev/checks.yml' }) }).handlers });
  const steps = await within(at).findByRole('list', { name: 'Ba việc còn lại' });
  expect(steps.textContent).toContain('Commit file .aidev/checks.yml.');
  expect(at.textContent).not.toContain('checks.yaml');
});

it.each([['.aidev/checks.yml', '.aidev/checks.yaml'], ['.aidev/checks.yaml', '.aidev/checks.yml']])('AC-12-54: commit dùng `%s`, thư mục repo vừa đổi sang `%s` mà chưa commit → mọi câu về file đang dùng ghi tên ở commit', async (path, renamed) => {
  const at = await open('checks', { configFiles: [use(path, 'local')], files: [{ path, uncommitted: true }, { path: renamed, uncommitted: true }] }, {
    over: createFakeChecks({ checks: () => ({ ...FAKE_CHECKS, inWorkdir: true, workdirFile: renamed }) }).handlers,
  });
  await within(at).findAllByRole('note');
  const texts = [...at.querySelectorAll('.sh-hint')].map((n) => n.textContent).filter((t) => t.includes('.aidev/checks.'));
  expect(texts.length).toBeGreaterThan(0);
  for (const text of texts) expect([text, text.includes(path), text.includes(renamed)]).toEqual([text, true, false]);
});
