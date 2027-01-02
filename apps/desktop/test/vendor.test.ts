import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { CODEX_EXE_PACKAGED } from '@aidev/engine-host';
import { LINUX, PLATFORMS, WINDOWS } from '@aidev/engine-host/platform';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { DESKTOP_ROOT } from '../build/bundle.ts';
import {
  BETTER_SQLITE_REL, KOFFI_REL, PACKAGE_PLATFORM, prebuildTargets, processAdapterPackageJson, stageBetterSqlite, stageKoffi, storePackageJson,
} from '../build/native.ts';
import { targetFromArgs } from '../build/target.ts';
import {
  CLAUDE_EXE_REL, CODEX_EXCLUDE, CODEX_EXE_REL, CODEX_VENDOR_REL, devClaudeExe, devCodexVendorDir, listVendorFiles, place, providerClaudePackageJson,
  providerCodexPackageJson, vendorCodex,
} from '../build/vendor.ts';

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

describe('T-06-31 — vendor Codex (ADR-001 §89)', () => {
  function write(file: string, text: string): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }

  it('T-06-31: codex.exe trong out/vendor/codex/<triple>/bin, khớp CODEX_EXE_PACKAGED (codexPathOverride) của engine-host', () => {
    expect(CODEX_EXE_REL).toBe(path.join('out', 'vendor', 'codex', 'x86_64-pc-windows-msvc', 'bin', 'codex.exe'));
    expect(CODEX_EXE_PACKAGED[0]).toBe('app.asar.unpacked');
    expect(path.join(...CODEX_EXE_PACKAGED.slice(1))).toBe(CODEX_EXE_REL);
  });

  it('T-06-31: electron-builder để out/vendor/** ngoài asar (asarUnpack) và đóng out/**', () => {
    const cfg = parse(fs.readFileSync(path.resolve(import.meta.dirname, '..', 'build', 'electron-builder.yml'), 'utf8')) as { files: string[]; asarUnpack: string[] };
    expect(cfg.files).toContain('out/**');
    expect(cfg.asarUnpack).toContain('out/vendor/**');
  });

  it('T-06-31: dev resolve vendor/<triple> qua provider-codex (package khai báo SDK): có bin/codex.exe, codex-path/, voice', () => {
    const dir = devCodexVendorDir(providerCodexPackageJson(REPO_ROOT));
    expect(path.basename(dir)).toBe('x86_64-pc-windows-msvc');
    const all = listVendorFiles(dir);
    expect(all).toContain('bin/codex.exe');
    expect(all.some((f) => f.startsWith('codex-path/'))).toBe(true);
    const kept = listVendorFiles(dir, CODEX_EXCLUDE);
    expect(kept.filter((f) => f.startsWith('codex-resources/voice/'))).toEqual([]);
    expect(kept).toContain('bin/codex.exe');
  });

  it('T-06-31: listVendorFiles bỏ đúng mục voice (cả cây con), không bỏ tên chỉ trùng tiền tố', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev codex '));
    for (const f of ['bin/codex.exe', 'codex-resources/voice/gst.dll', 'codex-resources/voice/sub/a.dll', 'codex-resources/voice2.exe', 'codex-resources/runner.exe']) write(path.join(dir, f), f);
    expect(listVendorFiles(dir, CODEX_EXCLUDE)).toEqual(['bin/codex.exe', 'codex-resources/runner.exe', 'codex-resources/voice2.exe']);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('T-06-31: vendorCodex chép giữ bố cục vào out/vendor/codex/<triple> (thư mục có khoảng trắng), bỏ voice, xoá file cũ', () => {
    const src = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev codex src '));
    const app = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev codex app '));
    for (const f of ['bin/codex.exe', 'codex-path/rg.exe', 'codex-package.json', 'codex-resources/voice/gst.dll', 'codex-resources/runner.exe']) write(path.join(src, f), f);
    const stale = path.join(app, 'out', 'vendor', 'codex', 'cu', 'old.exe');
    write(stale, 'cũ');
    const claude = path.join(app, CLAUDE_EXE_REL);
    write(claude, 'claude');
    const r = vendorCodex(REPO_ROOT, app, src);
    expect(r.dir).toBe(path.join(app, CODEX_VENDOR_REL));
    expect(r.files).toEqual(['bin/codex.exe', 'codex-package.json', 'codex-path/rg.exe', 'codex-resources/runner.exe']);
    expect(listVendorFiles(r.dir)).toEqual(r.files);
    expect(fs.readFileSync(path.join(r.dir, 'bin', 'codex.exe'), 'utf8')).toBe('bin/codex.exe');
    expect(r.bytes).toBe(r.files.reduce((n, f) => n + Buffer.byteLength(f), 0));
    expect(fs.existsSync(stale)).toBe(false);
    // Không đụng vendor Claude.
    expect(fs.existsSync(claude)).toBe(true);
    for (const d of [src, app]) fs.rmSync(d, { recursive: true, force: true });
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

describe('T-16-37 — koffi trong gói (Job Object kill cây tiến trình, ADR-006)', () => {
  it('T-16-37, AC-16-14: engine.mjs ở out/ nạp được koffi sau khi stage (trước đó: không tìm thấy → rơi về taskkill)', () => {
    const app = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev koffi '));
    // Như job-object.ts sau khi bundle: `createRequire(import.meta.url)('koffi')` với import.meta.url = out/engine.mjs.
    const fromEngine = createRequire(path.join(app, 'out', 'engine.mjs'));
    // Trên Windows (gói cài): không có NODE_PATH → MODULE_NOT_FOUND; máy dev có thể thấy koffi toàn cục nên so đường dẫn.
    const inApp = (): boolean => {
      try {
        return fromEngine.resolve('koffi').startsWith(path.join(app, KOFFI_REL) + path.sep);
      } catch {
        return false;
      }
    };
    stageBetterSqlite(REPO_ROOT, app);
    expect(inApp()).toBe(false);
    const { dir, files } = stageKoffi(REPO_ROOT, app, false);
    expect(dir).toBe(path.join(app, KOFFI_REL));
    expect(files).toContain('index.cjs');
    expect(files.filter((f) => /^(doc|vendor|lib)\/|\.(cc|hh)$/.test(f))).toEqual([]);
    // Còn better-sqlite3 (stageKoffi không xoá out/node_modules).
    expect(fs.existsSync(path.join(app, BETTER_SQLITE_REL, 'package.json'))).toBe(true);
    expect(inApp()).toBe(true);
    // Prebuild của nền tảng đang chạy được chép cạnh koffi → nạp được thật (Windows CI: win32-x64, Job Object dùng được).
    // Nạp trong process con: Windows khoá `koffi.node` đã nạp tới khi process thoát, nạp ở đây thì không xoá được thư mục tạm.
    const probe = `const r = require('node:module').createRequire(process.argv[1]); process.stdout.write(typeof r('koffi').load);`;
    const out = execFileSync(process.execPath, ['-e', probe, path.join(app, 'out', 'engine.mjs')], { encoding: 'utf8' });
    expect(out).toBe('function');
    fs.rmSync(app, { recursive: true, force: true });
  });

  it('T-16-37: build đóng gói (strict) thiếu prebuild win32-x64 → báo lỗi, không ra bản cài thiếu Job Object', () => {
    const app = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev koffi '));
    const hasWin = (() => {
      try {
        const src = fs.realpathSync(path.join(path.dirname(processAdapterPackageJson(REPO_ROOT)), 'node_modules', 'koffi'));
        createRequire(path.join(src, 'package.json')).resolve(`@koromix/koffi-${PACKAGE_PLATFORM}/package.json`);
        return true;
      } catch {
        return false;
      }
    })();
    if (hasWin) expect(stageKoffi(REPO_ROOT, app, true).files.some((f) => f.endsWith('/koffi.node'))).toBe(true);
    else expect(() => stageKoffi(REPO_ROOT, app, true)).toThrow(`koffi thiếu prebuild @koromix/koffi-${PACKAGE_PLATFORM}`);
    fs.rmSync(app, { recursive: true, force: true });
  });
});

describe('T-16-81 — một bảng nền tảng cho khâu đóng gói', () => {
  it('T-16-81: loại gói của mỗi hệ ở electron-builder.yml khớp bảng', () => {
    const cfg = parse(fs.readFileSync(path.resolve(import.meta.dirname, '..', 'build', 'electron-builder.yml'), 'utf8')) as Record<'win' | 'linux', { target: unknown }> & { executableName: string };
    const keys = { 'win32-x64': 'win', 'linux-x64': 'linux' } as const;
    for (const p of PLATFORMS) {
      expect(cfg[keys[p.id]].target).toEqual([{ target: p.packageType, arch: ['x64'] }]);
      expect(path.parse(p.appExe).name).toBe(cfg.executableName);
    }
  });

  it('T-16-81: --target chọn hệ; không ghi thì vẫn đóng gói Windows; ghi sai thì dừng', () => {
    expect(targetFromArgs(['--vendor'])).toBe(WINDOWS);
    expect(targetFromArgs(['--vendor', '--target', 'linux-x64'])).toBe(LINUX);
    for (const argv of [['--target'], ['--target', 'linux']]) expect(() => targetFromArgs(argv)).toThrow('không hỗ trợ');
  });

  it('T-16-81: gói Linux chỉ mang prebuild của Linux khi dựng trên Linux, gói Windows vẫn như cũ', () => {
    expect(prebuildTargets('linux', 'x64', LINUX)).toEqual(['linux-x64']);
    expect(prebuildTargets('win32', 'x64', WINDOWS)).toEqual(['win32-x64']);
  });

  it('T-16-81: Codex của gói Linux vào out/vendor/codex/<triple Linux>, bỏ voice, giữ quyền chạy', () => {
    const src = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev codex src '));
    const app = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev codex app '));
    for (const f of ['bin/codex', 'codex-path/rg', 'codex-resources/bwrap', 'codex-resources/voice/lib/gst.so']) {
      fs.mkdirSync(path.dirname(path.join(src, f)), { recursive: true });
      fs.writeFileSync(path.join(src, f), f, { mode: 0o755 });
    }
    const r = vendorCodex(REPO_ROOT, app, src, LINUX);
    expect(r.dir).toBe(path.join(app, 'out', 'vendor', 'codex', 'x86_64-unknown-linux-musl'));
    expect(r.files).toEqual(['bin/codex', 'codex-path/rg', 'codex-resources/bwrap']);
    const mode = (f: string): number => fs.statSync(f).mode;
    expect(mode(path.join(r.dir, 'bin', 'codex'))).toBe(mode(path.join(src, 'bin', 'codex')));
    for (const d of [src, app]) fs.rmSync(d, { recursive: true, force: true });
  });
});
