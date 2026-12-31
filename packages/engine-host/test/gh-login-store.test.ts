import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createGhLoginStore, GH_LOGIN_FILE } from '../src/gh-login-store.ts';

let home: string;
const file = () => path.join(home, GH_LOGIN_FILE);
beforeEach(() => (home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev gh '))));
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

describe('engine-host — gh-login.json (F10 R1, T-16-66)', () => {
  it('cất rồi mở lại app vẫn còn; dấu đăng nhập không nằm nguyên trong file', () => {
    createGhLoginStore(home).save('dau-an', 'Dev-A');
    expect(createGhLoginStore(home).load('dau-an')).toBe('Dev-A');
    expect(fs.readdirSync(home)).toEqual([GH_LOGIN_FILE]);
    expect(fs.readFileSync(file(), 'utf8')).not.toContain('dau-an');
  });

  it('dấu khác (đổi tài khoản) → bỏ hẳn bản cũ, kể cả khi dấu cũ quay lại', () => {
    createGhLoginStore(home).save('dau-an', 'Dev-A');
    expect(createGhLoginStore(home).load('dau-binh')).toBeNull();
    expect(createGhLoginStore(home).load('dau-an')).toBeNull();
    expect(fs.readFileSync(file(), 'utf8')).not.toContain('Dev-A');
  });

  it.each([['hỏng', '{"salt":'], ['null', 'null'], ['không có chuỗi ngẫu nhiên', '{"account":"x","login":"y"}'], ['tên lạ', '{"salt":"0123456789abcdef","account":"x","login":"a/../b"}']])(
    'file %s → coi như chưa có, ghi lại được', (_name, text) => {
      fs.writeFileSync(file(), text);
      const store = createGhLoginStore(home);
      expect(store.load('an')).toBeNull();
      store.save('an', 'Dev-A');
      expect(createGhLoginStore(home).load('an')).toBe('Dev-A');
    },
  );
});
