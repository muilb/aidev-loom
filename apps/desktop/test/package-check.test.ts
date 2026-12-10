// T-16-01: `workflows/` ở gốc repo được đóng vào `<resources>/workflows/` — kiểm dùng chung cho smoke bản phát hành và E2E.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { checkPackagedWorkflows } from '../scripts/package-check.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
function tmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev pkg '));
  dirs.push(d);
  return d;
}
function write(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

describe('T-16-01 — workflows trong gói (extraResources)', () => {
  it('T-16-01: mọi *.yaml của repo có trong <resources>/workflows và giống byte → ok', () => {
    const repo = tmp();
    const res = tmp();
    write(path.join(repo, 'chat.yaml'), 'id: chat\n');
    write(path.join(repo, 'README.md'), '# x');
    write(path.join(res, 'workflows', 'chat.yaml'), 'id: chat\n');
    expect(checkPackagedWorkflows(repo, res)).toEqual({ ok: true, packaged: ['chat.yaml'], problems: [] });
  });

  it('T-16-01: thiếu thư mục / thiếu file / khác nội dung → báo lỗi', () => {
    const repo = tmp();
    write(path.join(repo, 'chat.yaml'), 'id: chat\n');
    write(path.join(repo, 'sub', 'b.yml'), 'id: b\n');
    expect(checkPackagedWorkflows(repo, tmp()).ok).toBe(false);
    const res = tmp();
    write(path.join(res, 'workflows', 'chat.yaml'), 'id: khac\n');
    expect(checkPackagedWorkflows(repo, res).problems).toEqual(['khác nội dung: chat.yaml', 'thiếu sub/b.yml']);
  });

  it('T-16-01: electron-builder.yml đóng ../../workflows vào resources/workflows (YAML + README)', () => {
    const cfg = parse(fs.readFileSync(path.resolve(import.meta.dirname, '..', 'build', 'electron-builder.yml'), 'utf8')) as {
      extraResources: { from: string; to: string; filter: string[] }[];
    };
    expect(cfg.extraResources).toContainEqual({ from: '../../workflows', to: 'workflows', filter: ['**/*.yaml', '**/*.yml', 'README.md'] });
  });
});
