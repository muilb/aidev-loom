// T-04-24 (phần engine): `project.files` — gợi ý `@` chỉ trong readScope, bỏ file nhạy cảm (02 §7.3) và `.gitignore`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { registerChatViewHandlers, splitPrefix } from '../src/views/chat/index.ts';
import { chatHarness, type ChatHarness } from './helpers/chat-harness.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

let ch: ChatHarness;
const dirs: string[] = [];
afterEach(() => {
  ch?.dispose();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

type Out = { items: { path: string; kind: 'file' | 'dir' }[] };
const files = (prefix?: string, limit?: number) =>
  ch.call<Out>('project.files', { projectId: PROJECT_ID, ...(prefix !== undefined ? { prefix } : {}), ...(limit ? { limit } : {}) });

function project(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-files-'));
  dirs.push(dir);
  for (const f of ['src/app.ts', 'src/api.ts', 'src/Auth.ts', 'README.md', '.env', 'server.pem', 'dist/out.js', '.git/HEAD', 'node_modules/x/index.js']) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), 'x');
  }
  return dir;
}

function harness(dir: string, ignored: string[] = ['dist', 'node_modules']) {
  ch = chatHarness({
    projects: [{ id: PROJECT_ID, name: 'web-shop', path: dir, readAllow: [] }],
    register: (h) => registerChatViewHandlers(h.router),
  });
  ch.rt.gitIgnored = (_root, paths) => Promise.resolve(new Set(paths.filter((p) => ignored.includes(p.split('/')[0] ?? ''))));
  return ch;
}

describe('kernel/views/chat — project.files (T-04-24)', () => {
  it('F04 R4: gốc project → thư mục trước, bỏ .git, file nhạy cảm (.env, *.pem) và file bị .gitignore', async () => {
    harness(project());
    expect((await files()).items).toEqual([
      { path: 'src', kind: 'dir' },
      { path: 'README.md', kind: 'file' },
    ]);
  });

  it('F04 R4: prefix "src/a" → mục trong src/ bắt đầu bằng "a" (không phân biệt hoa thường), dấu /; limit ≤ 50', async () => {
    harness(project());
    expect((await files('src/a')).items.map((i) => i.path)).toEqual(['src/Auth.ts', 'src/api.ts', 'src/app.ts'].sort((a, b) => a.localeCompare(b)));
    expect((await files('src\\app')).items).toEqual([{ path: 'src/app.ts', kind: 'file' }]);
    expect((await files('src/', 1)).items).toHaveLength(1);
    await expect(files('', 51)).rejects.toThrow();
  });

  it('F04 R4: prefix thoát khỏi project (.., đường dẫn tuyệt đối) → rỗng; project không có → not_found', async () => {
    harness(project());
    expect((await files('../')).items).toEqual([]);
    expect((await files('src/../../')).items).toEqual([]);
    expect((await files('C:/Windows/')).items).toEqual([]);
    expect((await files('/etc/')).items).toEqual([]);
    expect((await files('khong-co/')).items).toEqual([]);
    await expect(ch.call('project.files', { projectId: '01JF0000000000000000000ZZZ' })).rejects.toMatchObject({ error: { code: 'not_found' } });
  });

  it('splitPrefix tách thư mục + đầu tên, chặn thoát', () => {
    expect(splitPrefix('src/a')).toEqual({ dir: 'src', name: 'a' });
    expect(splitPrefix('./src/./x')).toEqual({ dir: 'src', name: 'x' });
    expect(splitPrefix('a')).toEqual({ dir: '', name: 'a' });
    expect(splitPrefix('a/../b')).toBeNull();
    expect(splitPrefix('D:\\x')).toBeNull();
  });
});
