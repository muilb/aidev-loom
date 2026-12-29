// @vitest-environment jsdom
// T-16-49: các nhóm của Settings chia hai cột (F16 R31; nhóm Agent có cách bày riêng, T-12-54), trong khung thật với engine giả. Bề rộng do CSS (`css.test.ts`).
import type { SETTINGS_CATEGORIES } from '@aidev/contracts';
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
const CARDS: Record<Exclude<(typeof SETTINGS_CATEGORIES)[number], 'agent' | 'station'>, [left: string[], right: string[]]> = {
  general: [['Hiển thị', 'Cửa sổ và thông báo'], ['Dọn dữ liệu']],
  jev: [['Kết nối', 'Cài đặt'], ['Lượng dùng Jev', 'Thử câu hỏi', 'Điểm quyết định built-in']],
  limits: [['Chạy song song', 'Token đã dùng trong 24 giờ qua'], ['Budget']],
  security: [['Phạm vi đọc của agent', 'Guard'], ['Mức cô lập agent', 'Danh sách nhạy cảm (luôn chặn)', 'Đường dẫn bảo vệ mặc định', 'Khoá audit', 'Gói chẩn đoán']],
};

/** Tên các thẻ nằm ngay trong cột, không tính thẻ lồng bên trong. */
/** Đầu trang là tên danh mục (T-12-55). */
const TITLES = { general: 'Chung', jev: 'Jev', limits: 'Giới hạn', security: 'Bảo mật' } as const;

const cards = (column: Element) =>
  [...column.children].filter((e) => e.matches('.st-group')).map((e) => e.querySelector('h3, legend')?.textContent ?? '');

describe('Settings: hai cột (T-16-49)', () => {
  it.each(Object.keys(CARDS) as (keyof typeof CARDS)[])('AC-16-28 (một phần): nhóm %s có hai cột, đúng thẻ ở mỗi cột và đúng thứ tự', async (category) => {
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
