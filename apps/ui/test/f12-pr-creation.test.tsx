// @vitest-environment jsdom
// T-10-30 (F10 §5, F12 R23): dòng "Tạo PR" ở tab Tổng quan: loại host đang áp, cách tạo, lệnh của project. Chỉ xem.
import type { PrConfigView } from '@aidev/contracts';
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeProjectConfig } from '../src/screens/projects/fake-config.ts';
import { FAKE_PROJECT_IDS, createFakeProjects, defaultFakeProjects } from '../src/screens/projects/fake.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);

const projectId = FAKE_PROJECT_IDS.webShop;

async function rowOf(pr: PrConfigView | undefined, over: { remote?: string | null; fail?: boolean } = {}) {
  const store = createFakeProjects(defaultFakeProjects().map((p) => (p.id === projectId && over.remote !== undefined ? { ...p, remote: over.remote } : p)));
  const settings = seededSettings({ lastScreen: 'projects', projects: { projectId, tab: 'overview' } });
  const { engine } = await renderInShell({
    ...store.handlers, ...settings.handlers,
    'project.config': () => {
      if (over.fail) throw new Error('hỏng');
      return fakeProjectConfig(pr ? { pr } : {});
    },
  });
  const git = await screen.findByRole('region', { name: 'Git' });
  const row = () => within(git).queryByText('Tạo PR')?.closest('.pj-field') ?? null;
  return { engine, git, row };
}

describe('dòng "Tạo PR" ở tab Tổng quan (T-10-30)', () => {
  it.each<[PrConfigView, string]>([
    [{ host: 'github', resolvedHost: 'github', method: 'gh' }, 'GitHub · gh'],
    [{ host: 'gitlab', resolvedHost: 'gitlab', method: 'link' }, 'GitLab · chỉ có link'],
    [{ host: 'other', resolvedHost: 'other', method: 'link' }, 'Host khác · chỉ có link'],
  ])('AC-10-26 (UI): %o → ghi loại host và cách tạo, không có nút hay ô sửa', async (pr, text) => {
    const { git, row } = await rowOf(pr);
    expect(await within(git).findByText(text)).toBeTruthy();
    expect(row()?.querySelectorAll('button, input, code')).toHaveLength(0);
  });

  it('không khai loại host → nói rõ là app đoán', async () => {
    const { git } = await rowOf({ host: 'auto', resolvedHost: 'github', method: 'gh' });
    expect(await within(git).findByText('App đoán loại host theo địa chỉ remote.')).toBeTruthy();
  });

  it.each<[PrConfigView['method'], string | null]>([
    ['gh', 'Máy chưa cài gh, hoặc gh chạy không tạo được PR (ví dụ chưa đăng nhập), thì app chỉ đưa link.'],
    ['command', 'Lệnh chưa được tin cậy, chạy lỗi, quá giờ hoặc không in link PR dùng được thì app chỉ đưa link.'],
    ['link', null],
  ])('F10 R6: cách tạo `%s` → nói khi nào chỉ còn link', async (method, text) => {
    const { git, row } = await rowOf({ host: 'github', resolvedHost: 'github', method, ...(method === 'command' ? { create: ['tao-pr'] } : {}) });
    await within(git).findByText(/^GitHub · /);
    expect([...(row()?.querySelectorAll('.pj-hint') ?? [])].map((n) => n.textContent)).toEqual(text === null ? [] : [text]);
  });

  it('INV-21: project khai lệnh → hiện đủ lệnh, ký tự vô hình hiện thành mã', async () => {
    const { git, row } = await rowOf({ host: 'gitlab', resolvedHost: 'gitlab', method: 'command', create: ['glab', 'mr', 'create', '--title={title}', '--x=\u202Ea'] });
    expect(await within(git).findByText(/^GitLab · lệnh của project/)).toBeTruthy();
    expect(row()?.querySelector('code')?.textContent).toBe('["glab","mr","create","--title={title}","--x=⟨U+202E⟩a"]');
  });

  it('AC-10-68 (UI): mỗi biến ở pr.env một dòng, ghi máy đã có hay chưa', async () => {
    const env = [{ name: 'GITLAB_TOKEN', present: true }, { name: 'CI_JOB', present: false }];
    const { git, row } = await rowOf({ host: 'gitlab', resolvedHost: 'gitlab', method: 'command', create: ['glab'], env });
    await within(git).findByText('GITLAB_TOKEN');
    expect([...(row()?.querySelectorAll('p') ?? [])].map((p) => p.textContent)).toEqual([
      'GITLAB_TOKEN đã có trên máy', 'CI_JOB chưa có trên máy, hãy đặt biến rồi mở lại app', expect.stringContaining('thì app chỉ đưa link'),
      'Lệnh có nhận biến: địa chỉ remote đã đổi từ lúc tạo session thì app cũng chỉ đưa link.',
    ]);
  });

  it('file project hỏng hoặc không đọc được cấu hình → báo, không ghi cách tạo nào', async () => {
    const broken = await rowOf(undefined);
    expect(await within(broken.git).findByText('Không đọc được file project trong .aidev/.')).toBeTruthy();
    cleanup();
    const failed = await rowOf(undefined, { fail: true });
    expect(await within(failed.git).findByText(/^Không đọc được cấu hình \(mã /)).toBeTruthy();
  });

  it('không có remote → app không push nên không có dòng này', async () => {
    const { engine, row } = await rowOf({ host: 'auto', resolvedHost: null, method: 'link' }, { remote: null });
    await expect.poll(() => engine.calls.some((c) => c.name === 'project.config')).toBe(true);
    expect(row()).toBeNull();
  });
});
