import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DESKTOP_ROOT } from '../build/bundle.ts';
import { CLAUDE_EXE_REL, devClaudeExe, place, providerClaudePackageJson } from '../build/vendor.ts';

const REPO_ROOT = path.resolve(DESKTOP_ROOT, '..', '..');

describe('ADR-001 — vendor binary', () => {
  it('Phase 1 chỉ đóng gói claude.exe, đường dẫn trong out/vendor', () => {
    expect(CLAUDE_EXE_REL).toBe(path.join('out', 'vendor', 'claude', 'claude.exe'));
  });

  it('dev: resolve claude.exe qua provider-claude (package khai báo SDK)', () => {
    const exe = devClaudeExe(providerClaudePackageJson(REPO_ROOT));
    expect(path.basename(exe)).toBe('claude.exe');
    expect(fs.existsSync(exe)).toBe(true);
  });

  it('place: hard link / chép vào thư mục có khoảng trắng, ghi đè file cũ', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev vendor '));
    const src = path.join(dir, 'a.txt');
    fs.writeFileSync(src, 'mới');
    const dst = path.join(dir, 'out dir', 'b.txt');
    fs.mkdirSync(path.dirname(dst));
    fs.writeFileSync(dst, 'cũ');
    place(src, dst);
    expect(fs.readFileSync(dst, 'utf8')).toBe('mới');
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
