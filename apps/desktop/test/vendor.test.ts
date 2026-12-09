import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DESKTOP_ROOT } from '../build/bundle.ts';
import { BETTER_SQLITE_REL, PACKAGE_PLATFORM, prebuildTargets, stageBetterSqlite, storePackageJson } from '../build/native.ts';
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

describe('ADR-005 — better-sqlite3 (prebuild N-API, không rebuild)', () => {
  it('ADR-005: chỉ chép package.json, LICENSE, lib/ và prebuild cần; thư mục có khoảng trắng', () => {
    const app = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev native '));
    const { dir, files } = stageBetterSqlite(REPO_ROOT, app);
    expect(dir).toBe(path.join(app, BETTER_SQLITE_REL));
    expect(files).toContain('lib/index.js');
    expect(files).toContain(`prebuilds/${PACKAGE_PLATFORM}.node`);
    expect(files.filter((f) => /^(deps|src)(\/|$)|binding\.gyp$/.test(f))).toEqual([]);
    expect(files.filter((f) => f.startsWith('prebuilds/'))).toEqual(prebuildTargets().map((t) => `prebuilds/${t}.node`).sort());
    // Đúng bản của adapters/store (gói duy nhất import better-sqlite3).
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as { version: string };
    const storeDep = (JSON.parse(fs.readFileSync(storePackageJson(REPO_ROOT), 'utf8')) as { dependencies: Record<string, string> }).dependencies;
    expect(pkg.version).toBe(storeDep['better-sqlite3']);
    fs.rmSync(app, { recursive: true, force: true });
  });

  it('ADR-005: prebuild gồm nền tảng đóng gói win32-x64 + nền tảng đang chạy', () => {
    expect(prebuildTargets('win32', 'x64')).toEqual(['win32-x64']);
    expect(prebuildTargets('darwin', 'arm64')).toEqual(['win32-x64', 'darwin-arm64']);
  });
});
