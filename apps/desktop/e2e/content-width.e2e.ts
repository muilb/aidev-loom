/// <reference lib="dom" />
// T-16-49: bề rộng nội dung (F16 R31, AC-16-28) trên bản đóng gói E2E, engine thật + git thật, provider giả. Đo bằng DOM,
// không so ảnh: mỗi màn của bảng R31 ở cửa sổ 1 280, 1 920, 2 560 px; các nhóm của Settings quanh mốc khung chính 1 200 px.
import { expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { call, cleanupTmp, launch, openProjectTab, openSession, prepare, repoWithRemote, setWindowSize, tmp, trustWorkflow } from './packaged.ts';
import { LANGS, SHOT_ARGS, setLanguage } from './shots.ts';

const WF = 'e2e-be-rong';
const TITLE = 'Phiên bề rộng';
const FILES = {
  // Check in một finding (JSON ở stdout, 02 §6.2) rồi trượt: tab Kiểm tra có bảng, session kết thúc `failed`.
  '.aidev/checks.yaml': 'schema: aidev/checks@1\nchecks:\n  types: { run: "node scripts/check.mjs", timeout: 60 }\n',
  'scripts/check.mjs': `console.log(JSON.stringify({ summary: '1 lỗi', findings: [{ severity: 'major', file: 'a.ts', line: 1, message: 'Sai kiểu' }] }));\nprocess.exit(1);\n`,
  '.aidev/memory/auth-token.md':
    '---\nid: auth-token\ntitle: auth-token\nsummary: Refresh token phải qua TokenService\ntype: pitfall\npaths: [src/auth/**]\nsources: [{ pr: 1 }]\n---\nGọi thẳng gây race.\n',
  [`.aidev/workflows/${WF}.yaml`]: `schema: aidev/workflow@1
id: ${WF}
title: E2E bề rộng
input: { request: required }
workspace: worktree
steps:
  - id: code
    uses: agent
    with: { role: implementer, profile: read-only, prompt: "Làm theo yêu cầu." }
  - id: test
    uses: check
    with: { checks: [types] }
`,
  'a.ts': 'export const a = 1;\n',
};

const SIZES = [[1280, 800], [1920, 1080], [2560, 1440]] as const;
/** Sai số làm tròn điểm ảnh. */
const PX = 1.5;

async function resize(app: ElectronApplication, win: Page, width: number, height: number): Promise<void> {
  await setWindowSize(app, win, width, height);
  await expect.poll(() => win.evaluate(() => window.innerWidth), `cửa sổ rộng ${width} px`).toBe(width);
}

const mainWidth = (win: Page) => win.locator('.shell-main').evaluate((e) => e.clientWidth);
/**
 * Đặt khung chính (vùng đo `main`, không tính thanh cuộn) rộng đúng `width`. Luôn giữ chỗ cho thanh cuộn: nhóm vừa một màn khi
 * hai cột mà phải cuộn khi một cột thì bề rộng nhảy qua lại quanh mốc, không cỡ cửa sổ nào cho đúng 1 199 px.
 */
async function resizeMain(app: ElectronApplication, win: Page, width: number): Promise<void> {
  await win.locator('.shell-main').evaluate((e) => (e.style.overflowY = 'scroll'));
  await expect(async () => {
    const extra = (await win.evaluate(() => window.innerWidth)) - (await mainWidth(win));
    await resize(app, win, width + extra, 1000);
    expect(await mainWidth(win)).toBe(width);
  }).toPass({ timeout: 20_000 });
}

/**
 * Vị trí theo phần trong (trừ lề) của màn đang hiện: `left`, `right` là khoảng trống hai bên. Thanh cuộn dọc của khung nằm giữa màn và phần tử
 * không tính là chỗ trống: chữ dài ngắn mỗi lần chạy một khác (mã, số ms), nên cùng một bảng có lúc phải cuộn, có lúc không.
 */
interface Box { left: number; right: number; top: number; bottom: number; width: number; room: number }
const boxes = (win: Page, selector: string): Promise<Box[]> =>
  win.evaluate((sel) => {
    const host = document.querySelector('.shell-main .shell-screen:not([hidden])');
    if (!host) return [];
    const h = host.getBoundingClientRect();
    const cs = getComputedStyle(host);
    const [l, r] = [h.left + parseFloat(cs.paddingLeft), h.right - parseFloat(cs.paddingRight)];
    const scrollbars = (e: Element): number => {
      let sum = 0;
      for (let p = e.parentElement; p && p !== host; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowY)) sum += p.offsetWidth - p.clientWidth - p.clientLeft * 2;
      return sum;
    };
    return Array.from(host.querySelectorAll(sel), (e) => ({ b: e.getBoundingClientRect(), bar: scrollbars(e) }))
      .filter(({ b }) => b.width > 0)
      .map(({ b, bar }) => ({ left: b.left - l, right: r - bar - b.right, top: b.top, bottom: b.bottom, width: b.width, room: r - bar - l }));
  }, selector);
async function box(win: Page, selector: string): Promise<Box> {
  await expect(win.locator(`.shell-main ${selector}`).filter({ visible: true }).first()).toBeVisible();
  const [b] = await boxes(win, selector);
  if (!b) throw new Error(`không đo được ${selector}`);
  return b;
}
const near = (actual: number, expected: number, what: string) => expect.soft(Math.abs(actual - expected), `${what}: ${actual} ≠ ${expected}`).toBeLessThanOrEqual(PX);

/** Rộng hết chỗ (trừ lề `pad` mỗi bên), tối đa `max` px rồi căn giữa. */
async function expectCentered(win: Page, selector: string, max: number, at: string, pad = 0): Promise<void> {
  const b = await box(win, selector);
  near(b.width, Math.min(b.room - 2 * pad, max), `${at} ${selector} rộng`);
  near(b.left, b.right, `${at} ${selector} căn giữa`);
}
const expectFull = (win: Page, selector: string, at: string, pad = 0) => expectCentered(win, selector, Infinity, at, pad);
const columns = (win: Page, table: string) => win.locator(`${table} thead th`).evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));

const noSideScroll = async (win: Page, at: string) =>
  expect.soft(await win.evaluate(() => [document.documentElement, ...document.querySelectorAll('.shell-main')].every((e) => e.scrollWidth <= e.clientWidth)), `${at}: trang cuộn ngang`).toBe(true);

/** Nội dung tràn khỏi thẻ hoặc bị che (khung ẩn hay cuộn ngang) trong Settings. */
const spills = (win: Page): Promise<string[]> =>
  win.locator('.st-screen').evaluate((root) => {
    const out: string[] = [];
    for (const e of root.querySelectorAll<HTMLElement>('*')) {
      const r = e.getBoundingClientRect();
      // ≤ 1 px: chữ chỉ cho trình đọc màn hình.
      if (r.width <= 1 || r.height <= 1) continue;
      const name = `${e.tagName}.${e.className} "${(e.textContent ?? '').slice(0, 40)}"`;
      const card = e.parentElement?.closest('.st-group, .sh-card')?.getBoundingClientRect();
      if (card && (r.right > card.right + 1 || r.left < card.left - 1)) out.push(`tràn thẻ: ${name}`);
      if (!e.matches('input, textarea, select') && getComputedStyle(e).overflowX !== 'visible' && e.scrollWidth > e.clientWidth + 1) out.push(`bị che: ${name}`);
    }
    return out;
  });

const groups = (win: Page) => win.locator('.st-nav .sh-nav-item');
/** Số nhóm của Settings, tính cả Trạm (F17). */
const GROUPS = 6;
/** Mở nhóm thứ `i` của Settings, đợi nạp xong; nhóm Agent mở khung sửa của vai trò đầu; bung mọi phần thu gọn. `single`: nhóm Trạm lúc chưa nối chỉ có một thẻ. */
async function openGroup(win: Page, i: number): Promise<{ name: string; agent: boolean; single: boolean }> {
  await groups(win).nth(i).click();
  const name = (await groups(win).nth(i).innerText()).trim();
  await expect(win.locator('.st-screen h1, .st-screen h2').first()).toHaveText(name);
  await expect(win.locator('.st-content .sh-two-col, .st-content .st-agent, .st-content .st-form > .st-group').first()).toBeVisible();
  const agent = (await win.locator('.st-agent').count()) > 0;
  if (agent && (await win.locator('.st-panel').count()) === 0) await win.locator('.st-roles tbody button').first().click();
  await win.locator('.st-screen').evaluate((e) => e.querySelectorAll('details').forEach((d) => (d.open = true)));
  return { name, agent, single: !agent && (await win.locator('.st-content .sh-two-col').count()) === 0 };
}

// Khởi động exe dưới Playwright mất tới ~30 s trên máy dev.
test.describe.configure({ timeout: 300_000 });
test.afterAll(cleanupTmp);

test('AC-16-28: bề rộng nội dung từng màn đúng bảng R31 ở 1 280, 1 920, 2 560 px, không cuộn ngang; Settings hai cột từ khung chính 1 200 px, một cột ở 1 199 px, cùng mép trái, VI và JA', async () => {
  const p = repoWithRemote('aidev be rong ', FILES);
  const { app, win } = await launch({ AIDEV_HOME: tmp('aidev be rong home ') }, SHOT_ARGS);
  /** Đo màn đang mở ở cả ba cỡ cửa sổ; `measure` nhận nhãn để biết sai ở đâu. */
  const eachSize = async (screen: string, measure: (at: string) => Promise<void>) => {
    for (const [w, h] of SIZES) {
      await resize(app, win, w, h);
      await measure(`${screen} @${w}`);
      await noSideScroll(win, `${screen} @${w}`);
    }
  };
  /** Bảng dữ liệu: hết khung; từ 1 920 lên 2 560 px chỉ cột cuối rộng thêm. */
  const dataTable = async (screen: string, table: string, pad = 0) => {
    const widths: number[][] = [];
    await eachSize(screen, async (at) => {
      await expectFull(win, table, at, pad);
      widths.push(await columns(win, table));
    });
    const [, mid = [], big = []] = widths;
    mid.slice(0, -1).forEach((w, i) => near(big[i] ?? 0, w, `${screen}: cột ${i + 1} giữ nguyên`));
    expect.soft((big.at(-1) ?? 0) - (mid.at(-1) ?? 0), `${screen}: cột cuối nhận phần rộng thêm`).toBeGreaterThan(600);
  };
  try {
    const projectId = await prepare(win, p.repo, ['implementer']);
    await trustWorkflow(win, projectId, WF);

    await win.keyboard.press('Control+1');
    await eachSize('Chưa chọn session', (at) => expectCentered(win, '.ss-empty', 1000, at));

    const { session } = await call<{ session: { id: string } }>(win, 'session.create', { workflowId: WF, projectId, title: TITLE, request: 'Đọc a.ts' });
    await expect.poll(async () => (await call<{ state: string }>(win, 'session.get', { sessionId: session.id })).state, { timeout: 120_000 }).toBe('failed');
    await openSession(win, TITLE);
    await win.getByRole('tab', { name: 'Kiểm tra' }).click();
    await eachSize('Kiểm tra', async (at) => {
      await expectFull(win, '.ck', at);
      const [table, body] = [await box(win, '.ck-table'), await box(win, '.ck-body')];
      near(table.right, body.right, `${at}: bảng finding hết khung`);
    });
    await win.getByRole('tab', { name: 'Sự kiện' }).click();
    await dataTable('Sự kiện', '.ev-table', 8);

    await win.locator('.shell-iconbar-button[data-screen="needsYou"]').click();
    await eachSize('Cần bạn', (at) => expectCentered(win, '.nq', 1000, at));

    await win.keyboard.press('Control+2');
    await win.getByRole('combobox', { name: 'Project của màn này' }).filter({ visible: true }).selectOption(projectId);
    await win.locator('.wf-sidebar button').filter({ hasText: 'E2E bề rộng' }).click();
    await eachSize('Workflows', async (at) => {
      await expectCentered(win, '.wf-screen', 1600, at);
      expect.soft((await box(win, '.wf-steps')).width, `${at}: bảng bước`).toBeLessThanOrEqual(720 + PX);
    });

    await openProjectTab(win, 'repo e2e', 'Tổng quan');
    await eachSize('Projects', async (at) => {
      const [nav, tab] = [await box(win, '.pj-body > .sh-nav'), await box(win, '.pj-tab-content')];
      near(tab.width, Math.min(tab.room - tab.left, 1000), `${at}: cột nội dung`);
      near(tab.left - (nav.left + nav.width), 16, `${at}: sát danh mục tab`);
    });

    await win.keyboard.press('Control+4');
    await win.locator('.mm-item').first().click();
    await eachSize('Memory', async (at) => {
      await expectCentered(win, '.mm', 1600, at);
      const [content, facts] = [await box(win, '.mm-content'), await box(win, '.mm-facts')];
      expect.soft(facts.left, `${at}: thông tin mục ở cột phải`).toBeGreaterThan(content.left + content.width);
    });

    await win.keyboard.press('Control+5');
    const audit = win.locator('.shell-sidebar .sh-nav').filter({ visible: true });
    await dataTable('Audit', '.au-events');
    await audit.getByRole('button', { name: 'Báo cáo usage' }).click();
    const usage: number[][] = [];
    await eachSize('Báo cáo usage', async (at) => {
      await expectFull(win, '.au-usage-tokens .au-usage-table', at);
      const memory = await box(win, '.au-usage-memory .au-usage-table');
      near(memory.width, Math.min(memory.room, 700), `${at}: bảng ba cột`);
      usage.push(await columns(win, '.au-usage-tokens .au-usage-table'));
    });
    usage[1]?.forEach((w, i) => expect.soft(usage[2]?.[i], `Báo cáo usage: cột ${i + 1} rộng thêm`).toBeGreaterThan(w));

    // Settings: ba cỡ cửa sổ ở VI, rồi hai bên mốc 1 200 px ở VI và JA; không nhóm nào lệch mép trái.
    await win.keyboard.press('Control+Comma');
    await expect(groups(win)).toHaveCount(GROUPS);
    for (const [w, h] of SIZES) {
      await resize(app, win, w, h);
      const lefts: number[] = [];
      for (let i = 0; i < GROUPS; i++) {
        const at = `Settings ${(await openGroup(win, i)).name} @${w}`;
        await expectCentered(win, '.st-screen', 1600, at);
        lefts.push((await win.locator('.st-content').boundingBox())?.x ?? NaN);
        await noSideScroll(win, at);
      }
      if (w === 1920) for (const x of lefts) near(x, lefts[0] ?? NaN, 'Settings: mép trái giữa các nhóm');
    }
    for (const lang of LANGS) {
      await setLanguage(win, lang);
      await win.keyboard.press('Control+Comma');
      for (let i = 0; i < GROUPS; i++) {
        const { name, agent, single } = await openGroup(win, i);
        expect.soft(single, `${name}: chỉ nhóm Trạm có một thẻ`).toBe(i === GROUPS - 1);
        const cols = agent ? '.st-agent > .st-group:first-child, .st-agent > .st-panel' : '.sh-two-col > .st-form';
        for (const width of [1200, 1199]) {
          const at = `Settings ${name} (${lang}) khung chính ${width}`;
          await resizeMain(app, win, width);
          const [a, b] = await boxes(win, single ? '.st-form > .st-group' : cols);
          if (single && a) near(a.width, a.room, `${at}: thẻ rộng hết khung`);
          else if (!a || !b) throw new Error(`${at}: thiếu cột`);
          else if (width === 1200) {
            expect.soft(b.left, `${at}: cột phải đứng cạnh cột trái`).toBeGreaterThan(a.left + a.width);
            near(b.top, a.top, `${at}: hai cột cùng hàng`);
          } else {
            for (const x of [a, b]) near(x.width, x.room, `${at}: một cột, thẻ rộng hết khung`);
          }
          expect.soft(await spills(win), at).toEqual([]);
          await noSideScroll(win, at);
        }
      }
    }
  } finally {
    await app.close();
  }
});
