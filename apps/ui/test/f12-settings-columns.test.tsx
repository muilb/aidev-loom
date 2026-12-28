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

/** Tên thẻ theo thứ tự ở mỗi cột (Owner chốt 2026-12-28, issue #690). */
const CARDS: Record<(typeof SETTINGS_CATEGORIES)[number], [left: string[], right: string[]]> = {
  general: [['Giao diện', 'Cửa sổ và thông báo'], ['Dọn dữ liệu']],
  agent: [['Implementer (viết code)', 'Reviewer (review)'], ['Planner (lập kế hoạch)', 'Assistant (chat)', 'Vai trò của project', 'Kết quả resolve thực tế']],
  jev: [['Kết nối', 'Cài đặt'], ['Lượng dùng Jev', 'Thử câu hỏi', 'Điểm quyết định built-in']],
  limits: [['Chạy song song', 'Token đã dùng trong 24 giờ qua'], ['Budget']],
  security: [['Phạm vi đọc của agent', 'Guard'], ['Mức cô lập agent', 'Danh sách nhạy cảm (luôn chặn)', 'Đường dẫn bảo vệ mặc định', 'Khoá audit', 'Gói chẩn đoán']],
};

/** Tên các thẻ nằm ngay trong cột, không tính thẻ lồng bên trong. */
/** Đầu trang là tên danh mục (T-12-55). */
const TITLES = { general: 'Chung', agent: 'Agent', jev: 'Jev', limits: 'Giới hạn', security: 'Bảo mật' } as const;

const cards = (column: Element) =>
  [...column.children].filter((e) => e.matches('.st-group')).map((e) => e.querySelector('h3, legend')?.textContent ?? '');

describe('Settings: hai cột (T-16-49)', () => {
  it.each(SETTINGS_CATEGORIES)('AC-16-28 (một phần): nhóm %s có hai cột, đúng thẻ ở mỗi cột và đúng thứ tự', async (category) => {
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
    await screen.findByRole('heading', { level: 1, name: TITLES[category] });
    const columns = await waitFor(() => {
      const found = [...document.querySelectorAll('.st-content > .sh-two-col > .st-form, .st-content > .st-form > .sh-two-col > .st-form')];
      expect(found).toHaveLength(2);
      return found;
    });
    await waitFor(() => expect(columns.map(cards)).toEqual(CARDS[category]));
  });
});
