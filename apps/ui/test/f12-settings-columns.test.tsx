// @vitest-environment jsdom
// T-16-49: mọi nhóm của Settings chia hai cột (F16 R31), trong khung thật với engine giả. Bề rộng do CSS (`css.test.ts`).
import { SETTINGS_CATEGORIES } from '@aidev/contracts';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeRoles } from '../src/screens/projects/fake-roles.ts';
import { createFakeProjects } from '../src/screens/projects/fake.ts';
import { createFakeAgents, fakeProvider } from '../src/screens/settings/fake-agents.ts';
import { createFakeGuards } from '../src/screens/settings/fake-guards.ts';
import { createFakeJev } from '../src/screens/settings/fake-jev.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);

const FIRST: Record<(typeof SETTINGS_CATEGORIES)[number], [left: string, right: string]> = {
  general: ['Ngôn ngữ', 'Dọn dữ liệu'],
  agent: ['Provider', 'Planner (lập kế hoạch)'],
  jev: ['Kết nối', 'Thử câu hỏi'],
  limits: ['Chạy song song', 'Budget'],
  security: ['Mức cô lập', 'Guard'],
};

describe('Settings: hai cột (T-16-49)', () => {
  it.each(SETTINGS_CATEGORIES)('AC-16-28 (một phần): nhóm %s có hai cột, cột nào cũng có nội dung, đúng thứ tự đọc', async (category) => {
    const settings = seededSettings({ lastScreen: 'settings', settings: { category } });
    const projects = createFakeProjects();
    await renderInShell({
      ...settings.handlers,
      ...projects.handlers,
      ...createFakeAgents({ providers: [fakeProvider('claude')] }).handlers,
      ...createFakeRoles({ settings: settings.current, setCustomRoles: settings.setCustomRoles, projects: projects.list }).handlers,
      ...createFakeJev(settings.current).handlers,
      ...createFakeGuards(() => settings.current().security.guards).handlers,
    });
    await screen.findByRole('heading', { level: 1, name: 'Settings' });
    const columns = await waitFor(() => {
      const found = [...document.querySelectorAll('.st-content > .sh-two-col > .st-form, .st-content > .st-form > .sh-two-col > .st-form')];
      expect(found).toHaveLength(2);
      return found;
    });
    await waitFor(() => columns.forEach((c, i) => expect(c.textContent?.trim().startsWith(FIRST[category][i as 0 | 1])).toBe(true)));
  });
});
