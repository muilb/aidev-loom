import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claudeAccountMark } from '../src/account.ts';
import { createClaudeProvider } from '../src/index.ts';

let home: string;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'claude home '));
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const login = (dir = path.join(home, '.claude')) => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '.credentials.json'), 'không đọc file này');
};
const profile = (accountUuid: string, extra = '', dir = home) =>
  fs.writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ extra, oauthAccount: { accountUuid } }));

describe('dấu nhận tài khoản Claude (F12 R6, T-16-62)', () => {
  it('theo mã tài khoản: phần khác của file đổi thì giữ, đổi tài khoản thì khác, đăng xuất thì null', () => {
    const mark = claudeAccountMark({}, home);
    expect(mark()).toBeNull();
    login();
    profile('ma-an');
    const an = mark();
    expect(an).toMatch(/^[0-9a-f]{16}$/);
    profile('ma-an', 'lịch sử dài hơn');
    expect(mark()).toBe(an);
    profile('ma-binh', 'x');
    expect(mark()).not.toBe(an);
    fs.rmSync(path.join(home, '.claude', '.credentials.json'));
    expect(mark()).toBeNull();
  });

  it('file đang bị ghi dở → giữ dấu đã đọc; không có mã tài khoản → vẫn ra dấu', () => {
    login();
    const mark = claudeAccountMark({}, home);
    expect(mark()).toMatch(/^[0-9a-f]{16}$/);
    profile('ma-an');
    const an = mark();
    fs.writeFileSync(path.join(home, '.claude.json'), '{"oauthAcc');
    expect(mark()).toBe(an);
  });

  it('khoá trong env thắng đăng nhập; đổi khoá thì khác; CLAUDE_CONFIG_DIR dùng thư mục riêng', () => {
    login();
    profile('ma-an');
    const byLogin = claudeAccountMark({}, home)();
    const byKey = ['khoa-mot', 'khoa-hai'].map((k) => claudeAccountMark({ ANTHROPIC_API_KEY: k }, home)());
    expect(new Set([byLogin, ...byKey]).size).toBe(3);
    const dir = path.join(home, 'rieng');
    login(dir);
    profile('ma-binh', '', dir);
    expect(claudeAccountMark({ CLAUDE_CONFIG_DIR: dir }, home)()).not.toBe(byLogin);
  });

  it('readModels không đọc được → ném lỗi, không trả danh sách dự phòng', async () => {
    const provider = createClaudeProvider({ env: {}, homeDir: home, query: (() => ({ close: () => undefined })) as never });
    await expect(provider.readModels?.()).rejects.toThrow();
    expect((await provider.listModels()).length).toBeGreaterThan(0);
  });
});
