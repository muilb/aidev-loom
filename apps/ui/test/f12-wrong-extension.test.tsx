// @vitest-environment jsdom
// T-05-67: file cấu hình `.aidev/*.yml` không có hiệu lực thì tab dùng file đó phải nói (F12 R3; AC-12-54), trong khung thật với engine giả.
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeChecks, FAKE_CHECKS } from '../src/screens/projects/fake-checks.ts';
import { createFakeProjectConfig } from '../src/screens/projects/fake-config.ts';
import { createFakeRoles } from '../src/screens/projects/fake-roles.ts';
import { FAKE_PROJECT_IDS, createFakeProjects } from '../src/screens/projects/fake.ts';
import { createFakeAgents, fakeProvider } from '../src/screens/settings/fake-agents.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);
const ID = FAKE_PROJECT_IDS.webShop;

async function notes(tab: 'team' | 'checks' | 'security' | 'agent', paths: readonly string[], lng: 'vi' | 'ja' = 'vi') {
  const store = createFakeProjects();
  const settings = seededSettings({ lastScreen: 'projects', selectedProjectId: ID, projects: { projectId: ID, tab } }, lng);
  const env = await renderInShell(
    {
      ...store.handlers, ...settings.handlers, ...createFakeAgents({ providers: [fakeProvider('claude')] }).handlers,
      ...createFakeProjectConfig({ files: paths.map((path) => ({ path: `.aidev/${path}`, uncommitted: false })) }).handlers,
      ...createFakeRoles({ settings: settings.current, projects: store.list, roles: {} }).handlers,
      ...createFakeChecks({ checks: () => ({ ...FAKE_CHECKS, checks: [], problem: 'missing', message: null, inWorkdir: false }) }).handlers,
    },
    lng,
  );
  const panel = await screen.findByRole('tabpanel', {}, { timeout: 5000 });
  await waitFor(() => expect(env.engine.calls.some((c) => c.name === 'project.config')).toBe(true));
  return { panel, found: () => within(panel).queryAllByRole('note').map((n) => n.textContent).filter((x) => x?.includes('.yml')) };
}
const rename = (f: string) => `.aidev/${f}.yml không có hiệu lực vì app chỉ đọc .aidev/${f}.yaml. Đổi tên file thành .aidev/${f}.yaml rồi commit vào branch base.`;

describe('file cấu hình đuôi .yml (T-05-67)', () => {
  it.each([
    ['team', ['project']],
    ['checks', ['checks']],
    ['security', ['guards', 'policy']],
    ['agent', ['roles']],
  ] as const)('AC-12-54: tab %s báo đúng file của mình, nêu tên cần đổi', async (tab, files) => {
    const { found } = await notes(tab, ['project.yml', 'checks.yml', 'guards.yml', 'policy.yml', 'roles.yml']);
    await waitFor(() => expect(found()).toEqual(files.map(rename)));
  });

  it('AC-12-54: có cả hai đuôi → báo chuyển sang file .yaml rồi xoá file .yml', async () => {
    const { found } = await notes('security', ['guards.yaml', 'guards.yml']);
    await waitFor(() => expect(found()).toEqual(['.aidev/guards.yml không có hiệu lực vì app chỉ đọc .aidev/guards.yaml. Chuyển phần còn cần sang .aidev/guards.yaml, xoá .aidev/guards.yml rồi commit vào branch base.']));
  });

  it('không có file .yml, hay .yml nằm ở thư mục con → không báo', async () => {
    const { found, panel } = await notes('security', ['guards.yaml', 'roles/guards.yml', 'workflows/guards.yml']);
    await within(panel).findByText(/Guard/i, { selector: 'h3' });
    expect(found()).toEqual([]);
  });

  it('tab Checks: câu báo đứng trước nút đề xuất `checks.yaml`', async () => {
    const { panel, found } = await notes('checks', ['checks.yml']);
    await waitFor(() => expect(found()).toHaveLength(1));
    const propose = within(panel).getByRole('button', { name: /[Đđ]ề xuất/ });
    expect((within(panel).getAllByRole('note')[0] as HTMLElement).compareDocumentPosition(propose) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
