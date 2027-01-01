/// <reference lib="dom" />
// F03 R3b, R15 trên bản đóng gói: cột hay thanh "Cần bạn" quanh mốc khung chính 1 100 px, và bề rộng khung hội thoại. Đo bằng DOM, không so ảnh.
import fs from 'node:fs';
import path from 'node:path';
import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import { call, cleanupTmp, launch, openSession, prepare, repoWithRemote, setWindowSize, tmp, trustWorkflow } from './packaged.ts';

const WF = 'e2e-cho-duyet';
const TITLE = 'Phiên chờ duyệt';
const LONG = 'Câu trả lời dài để đoạn văn phải xuống dòng ở mọi bề rộng. '.repeat(12);
const FILES = {
  '.aidev/checks.yaml': 'schema: aidev/checks@1\nchecks:\n  types: { run: "node scripts/check.mjs", timeout: 60 }\n',
  'scripts/check.mjs': `console.log(JSON.stringify({ summary: '40 lỗi', findings: Array.from({ length: 40 }, (_, i) => ({ severity: 'major', file: 'src/mot/duong/dan/dai/file-' + i + '.ts', line: i + 1, message: 'Sai kiểu ở chỗ ' + i })) }));\nprocess.exit(1);\n`,
  [`.aidev/workflows/${WF}.yaml`]: `schema: aidev/workflow@1
id: ${WF}
title: E2E chờ duyệt
input: { request: required }
workspace: worktree
steps:
  - id: code
    uses: agent
    with: { role: implementer, profile: read-only, prompt: "{{session.request}}" }
  - id: test
    uses: check
    with: { checks: [types] }
    on_fail: continue
  - id: duyet
    uses: approval
    with: { title: "Duyệt thay đổi", show: [diff, checks], on_changes: code }
`,
  'a.ts': 'export const a = 1;\n',
};
/** Sai số làm tròn điểm ảnh. */
const PX = 1.5;

/** Đặt khung chính (vùng đo `main`) rộng đúng `width` px. */
async function resizeMain(app: ElectronApplication, win: Page, width: number): Promise<void> {
  const main = () => win.locator('.shell-main').evaluate((e) => e.clientWidth);
  await expect(async () => {
    await setWindowSize(app, win, width + (await win.evaluate(() => window.innerWidth)) - (await main()), 900);
    expect(await main()).toBe(width);
  }).toPass({ timeout: 20_000 });
}
async function box(win: Page, selector: string) {
  const el = win.locator(`.shell-main ${selector}`).filter({ visible: true }).first();
  await expect(el).toBeVisible();
  return el.evaluate((e) => {
    const { left, right, top, bottom, width } = e.getBoundingClientRect();
    return { left, right, top, bottom, width };
  });
}
const near = (actual: number, expected: number, what: string) => expect.soft(Math.abs(actual - expected), `${what}: ${actual} ≠ ${expected}`).toBeLessThanOrEqual(PX);
const noSideScroll = async (win: Page, at: string) =>
  expect.soft(await win.evaluate(() => [document.documentElement, ...document.querySelectorAll('.shell-main')].every((e) => e.scrollWidth <= e.clientWidth)), `${at}: trang cuộn ngang`).toBe(true);
/** Bề rộng đoạn văn dài nhất đang hiện, và mép phải của nó. */
const prose = (win: Page) =>
  win.locator('.shell-main .tr-scroll').filter({ visible: true }).evaluate((root) => {
    const p = [...root.querySelectorAll('.md p')].map((e) => e.getBoundingClientRect()).sort((a, b) => b.width - a.width)[0];
    return { width: p?.width ?? 0, right: p?.right ?? 0 };
  });

test.describe.configure({ timeout: 240_000 });
test.afterAll(cleanupTmp);

test('AC-03-25, AC-03-26, AC-03-27: cột duyệt từ 1 100 px, hẹp hơn là thanh; đổi mốc giữ chữ đang viết; khung hội thoại 1 000 px ở giữa phần còn lại', async () => {
  const script = path.join(tmp('aidev cho duyet script '), 'kịch bản.yaml');
  fs.writeFileSync(script, JSON.stringify({ schema: 'aidev/fake-script@1', steps: { chat: { text: LONG }, code: { text: LONG } } }));
  const p = repoWithRemote('aidev cho duyet ', FILES);
  const { app, win } = await launch({ AIDEV_HOME: tmp('aidev cho duyet home '), AIDEV_E2E_FAKE_SCRIPT: script });
  try {
    const projectId = await prepare(win, p.repo, ['implementer', 'assistant']);
    await trustWorkflow(win, projectId, WF);
    const create = async (input: object) => (await call<{ session: { id: string } }>(win, 'session.create', { projectId, ...input })).session.id;
    const waiting = (sessionId: string) => expect.poll(async () => (await call<{ state: string }>(win, 'session.get', { sessionId })).state, { timeout: 120_000 }).toBe('waiting');
    const chat = await create({ workflowId: 'chat', request: 'Câu hỏi của người dùng' });
    const flow = await create({ workflowId: WF, title: TITLE, request: 'Đọc a.ts' });
    await waiting(chat);
    await waiting(flow);
    await win.keyboard.press('Control+1');
    await openSession(win, TITLE);
    const card = win.getByRole('region', { name: /^Cần bạn/ });
    const approve = card.getByRole('button', { name: /^Duyệt/ });
    const ask = card.getByRole('button', { name: /^Yêu cầu sửa/ });
    const note = card.getByRole('textbox', { name: 'Nhận xét' });
    const decided = async () => (await call<{ state: string }>(win, 'session.get', { sessionId: flow })).state;

    await test.step('1 100 px: cột 380 px bên phải, nút thấy được dù thẻ có 40 vấn đề', async () => {
      await resizeMain(app, win, 1100);
      const [col, body] = [await box(win, '.ny'), await box(win, '.tr-scroll')];
      near(col.width, 380, 'cột duyệt');
      expect.soft(col.left, 'cột nằm bên phải hội thoại').toBeGreaterThanOrEqual(body.right - PX);
      await expect(card.locator('.ap-body')).toContainText('file-39.ts');
      for (const b of [approve, ask]) await expect(b).toBeInViewport({ ratio: 1 });
      expect(await win.locator('.shell-main').evaluate((e) => e.scrollHeight - e.clientHeight), 'trang không cuộn dọc').toBeLessThanOrEqual(1);
      await noSideScroll(win, '1100');
    });
    await test.step('1 099 px: thanh nằm trên các tab, ô nhận xét ẩn', async () => {
      await resizeMain(app, win, 1099);
      const [bar, tabs] = [await box(win, '.ny'), await box(win, '[role=tablist]')];
      expect.soft(bar.bottom, 'thanh ở trên tab').toBeLessThanOrEqual(tabs.top + PX);
      expect.soft(bar.width, 'thanh rộng hết khung').toBeGreaterThan(1000);
      await expect(note).toBeHidden();
      await expect(approve).toBeInViewport({ ratio: 1 });
    });
    await test.step('"Yêu cầu sửa" ở dạng thanh: bung ra, vào ô nhận xét, chưa gửi gì', async () => {
      await ask.click();
      await expect(note).toBeFocused();
      expect(await decided()).toBe('waiting');
      await win.keyboard.type('đang viết dở');
      for (const width of [1100, 1099]) {
        await resizeMain(app, win, width);
        await expect(note).toBeVisible();
        await expect(note).toHaveValue('đang viết dở');
      }
      expect(await decided()).toBe('waiting');
    });
    await test.step('1 592 px có cột duyệt: hội thoại vẫn 1 000 px, ở giữa phần bên trái cột', async () => {
      await resizeMain(app, win, 1592);
      const [scroll, frame, col] = [await box(win, '.tr-scroll'), await box(win, '.tr-canvas'), await box(win, '.ny')];
      near(frame.width, 1000, 'khung hội thoại');
      near(frame.left - scroll.left, scroll.right - frame.right, 'căn giữa');
      expect.soft(frame.right, 'không bị cột che').toBeLessThanOrEqual(col.left);
      expect.soft((await prose(win)).width).toBeLessThanOrEqual(760 + PX);
    });
    await test.step('chat, không có cột duyệt: 1 592 px và 800 px', async () => {
      await win.locator('.shell-sidebar').getByRole('treeitem', { name: /^Chats\s*1$/ }).click();
      await win.getByRole('list', { name: 'Chats' }).getByRole('button', { name: /Câu hỏi của người dùng/ }).click();
      await resizeMain(app, win, 1592);
      const [scroll, frame, user] = [await box(win, '.tr-scroll'), await box(win, '.tr-canvas'), await box(win, '.tr-user')];
      near(frame.width, 1000, 'khung hội thoại');
      near(frame.left - scroll.left, scroll.right - frame.right, 'căn giữa');
      const text = await prose(win);
      near(text.width, 760, 'đoạn văn dài');
      near(user.right, text.right, 'mép phải tin người dùng và đoạn văn');
      await resizeMain(app, win, 800);
      expect.soft((await box(win, '.tr-canvas')).width).toBeLessThan(800);
      expect.soft((await prose(win)).right).toBeLessThanOrEqual((await box(win, '.tr-scroll')).right);
      await noSideScroll(win, '800');
    });
  } finally {
    await app.close();
  }
});
