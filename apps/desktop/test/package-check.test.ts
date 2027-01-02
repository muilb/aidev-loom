// T-06-31: vendor Codex trong app.asar.unpacked (ADR-001).
// T-16-01: `workflows/` ở gốc repo được đóng vào `<resources>/workflows/` — kiểm dùng chung cho smoke bản phát hành và E2E.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LINUX } from '@aidev/engine-host/platform';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { moveRuntimeLicenses, RIPGREP_EXE_REL, RIPGREP_LICENSE, RUNTIME_LICENSES } from '../build/licenses.ts';
import { NATIVE_MODULES_REL } from '../build/native.ts';
import { CODEX_VENDOR_REL } from '../build/vendor.ts';
import { checkPackagedCodex, checkPackagedKoffi, checkPackagedLicenses, checkPackagedWorkflows, PROMPT_FILE } from '../scripts/package-check.ts';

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
    expect(cfg.extraResources).toContainEqual({
      from: '../../workflows', to: 'workflows', filter: ['**/*.yaml', '**/*.yml', 'prompts/**/*.md', 'README.md'],
    });
  });

  it('T-06-35: prompts/*.md của repo phải có trong gói và giống byte; .md khác (README) không bắt buộc', () => {
    const repo = tmp();
    write(path.join(repo, 'implement.yaml'), 'id: implement\n');
    write(path.join(repo, 'prompts', 'plan.md'), '# plan\n');
    write(path.join(repo, 'README.md'), '# x');
    const res = tmp();
    write(path.join(res, 'workflows', 'implement.yaml'), 'id: implement\n');
    expect(checkPackagedWorkflows(repo, res).problems).toEqual(['thiếu prompts/plan.md']);
    write(path.join(res, 'workflows', 'prompts', 'plan.md'), '# khác\n');
    expect(checkPackagedWorkflows(repo, res).problems).toEqual(['khác nội dung: prompts/plan.md']);
    write(path.join(res, 'workflows', 'prompts', 'plan.md'), '# plan\n');
    expect(checkPackagedWorkflows(repo, res)).toEqual({ ok: true, packaged: ['implement.yaml', 'prompts/plan.md'], problems: [] });
  });

  it('T-06-35: mọi prompt_file của workflow built-in nằm trong prompts/*.md (đúng bộ lọc đóng gói) và có thật', () => {
    const dir = path.resolve(import.meta.dirname, '..', '..', '..', 'workflows');
    const refs: string[] = [];
    for (const f of fs.readdirSync(dir).filter((n) => /\.ya?ml$/i.test(n))) {
      const w = parse(fs.readFileSync(path.join(dir, f), 'utf8')) as { steps?: { with?: { prompt_file?: string } }[] };
      for (const s of w.steps ?? []) if (s.with?.prompt_file !== undefined) refs.push(s.with.prompt_file);
    }
    expect(refs.length).toBeGreaterThan(0);
    for (const r of refs) {
      expect(r).toMatch(PROMPT_FILE);
      expect(fs.existsSync(path.join(dir, ...r.split('/')))).toBe(true);
    }
  });
});

describe('T-06-31 — vendor Codex trong gói (app.asar.unpacked)', () => {
  const SRC = ['bin/codex-code-mode-host.exe', 'bin/codex.exe', 'codex-package.json', 'codex-path/rg.exe', 'codex-resources/runner.exe', 'codex-resources/voice/gst.dll'];
  function source(): string {
    const src = tmp();
    for (const f of SRC) write(path.join(src, f), f);
    return src;
  }
  function packaged(files: readonly string[]): { res: string; dir: string } {
    const res = tmp();
    const dir = path.join(res, 'app.asar.unpacked', CODEX_VENDOR_REL);
    for (const f of files) write(path.join(dir, f), f);
    return { res, dir };
  }

  it('T-06-31: đủ file của vendor/<triple> nguồn (trừ voice), cùng kích thước → ok', () => {
    const { res } = packaged(SRC.filter((f) => !f.includes('/voice/')));
    expect(checkPackagedCodex(source(), res)).toEqual({ ok: true, packaged: SRC.filter((f) => !f.includes('/voice/')), problems: [] });
  });

  it('T-06-31: thiếu thư mục / thiếu file / khác kích thước / còn voice → báo lỗi', () => {
    const src = source();
    expect(checkPackagedCodex(src, tmp()).ok).toBe(false);
    const { res, dir } = packaged(['bin/codex.exe', 'codex-package.json', 'codex-resources/runner.exe', 'codex-resources/voice/gst.dll']);
    write(path.join(dir, 'codex-package.json'), 'khác dài hơn');
    expect(checkPackagedCodex(src, res).problems).toEqual([
      'thiếu bin/codex-code-mode-host.exe', 'khác kích thước: codex-package.json', 'thiếu codex-path/rg.exe', 'thiếu codex-path/', 'không được đóng gói: codex-resources/voice',
    ]);
  });

  it('T-06-31: nguồn không có codex.exe / codex-path (bố cục SDK đổi khi nâng bản) → báo lỗi dù gói khớp nguồn', () => {
    const src = tmp();
    write(path.join(src, 'codex', 'codex.exe'), 'codex/codex.exe');
    const { res } = packaged(['codex/codex.exe']);
    expect(checkPackagedCodex(src, res).problems).toEqual(['thiếu bin/codex.exe', 'thiếu codex-path/']);
  });
});

describe('T-16-37 — prebuild koffi trong gói (app.asar.unpacked)', () => {
  it('T-16-37: có win32_x64/koffi.node → ok; thiếu thư mục / thiếu .node → báo lỗi', () => {
    const res = tmp();
    expect(checkPackagedKoffi(res)).toHaveLength(1);
    const dir = path.join(res, 'app.asar.unpacked', NATIVE_MODULES_REL, '@koromix', 'koffi-win32-x64');
    write(path.join(dir, 'index.js'), 'x');
    expect(checkPackagedKoffi(res)).toEqual([`thiếu koffi.node trong ${dir}`]);
    write(path.join(dir, 'win32_x64', 'koffi.node'), 'x');
    expect(checkPackagedKoffi(res)).toEqual([]);
  });
});

describe('T-16-59 — giấy phép thư viện trong gói', () => {
  function packed(): { staged: string; app: string; resources: string } {
    const [staged, app] = [tmp(), tmp()];
    const resources = path.join(app, 'resources');
    for (const dir of [staged, path.join(resources, 'licenses')]) for (const f of ['zod.txt', 'koffi.txt']) write(path.join(dir, f), `của ${f}`);
    for (const f of Object.keys(RUNTIME_LICENSES)) write(path.join(app, f), f);
    moveRuntimeLicenses(app);
    return { staged, app, resources };
  }

  it('T-16-59: đủ thư viện, Electron và Chromium ở một thư mục → ok', () => {
    const { staged, app, resources } = packed();
    expect(checkPackagedLicenses(staged, resources)).toEqual([]);
    expect(fs.readdirSync(app)).toEqual(['resources']);
    expect(fs.readdirSync(path.join(resources, 'licenses')).sort()).toEqual(['chromium.html', 'electron.txt', 'koffi.txt', 'zod.txt']);
  });

  it('T-16-59: thiếu file, khác nội dung, thiếu Chromium, hoặc lần build không ghi giấy phép nào → báo lỗi', () => {
    const { staged, resources } = packed();
    fs.rmSync(path.join(resources, 'licenses', 'zod.txt'));
    write(path.join(resources, 'licenses', 'koffi.txt'), 'khác');
    fs.rmSync(path.join(resources, 'licenses', 'chromium.html'));
    expect(checkPackagedLicenses(staged, resources)).toEqual(['thiếu chromium.html', 'khác nội dung: koffi.txt', 'thiếu zod.txt']);
    expect(checkPackagedLicenses(tmp(), resources)).toHaveLength(1);
  });

  it('T-16-59: có rg.exe của Codex mà thiếu giấy phép ripgrep → báo lỗi, kể cả khi lần build cũng không ghi', () => {
    const { staged, resources } = packed();
    write(path.join(resources, 'app.asar.unpacked', RIPGREP_EXE_REL), 'exe');
    expect(checkPackagedLicenses(staged, resources)).toEqual(['thiếu ripgrep.txt']);
    for (const dir of [staged, path.join(resources, 'licenses')]) write(path.join(dir, RIPGREP_LICENSE), 'MIT');
    expect(checkPackagedLicenses(staged, resources)).toEqual([]);
    fs.rmSync(path.join(resources, 'licenses', RIPGREP_LICENSE));
    expect(checkPackagedLicenses(staged, resources)).toEqual(['thiếu ripgrep.txt']);
  });

  it('T-16-59: Electron đổi tên file giấy phép → đóng gói dừng', () => {
    expect(() => moveRuntimeLicenses(tmp())).toThrow('ENOENT');
  });
});

describe('T-16-81 — bước kiểm có sẵn dùng được cho gói Linux', () => {
  const unpacked = (res: string, ...rel: string[]): string => path.join(res, 'app.asar.unpacked', 'out', ...rel);
  const codexDir = (res: string): string => unpacked(res, 'vendor', 'codex', 'x86_64-unknown-linux-musl');

  it('T-16-81: đủ file Codex và koffi của Linux → ok; gói Windows không qua được phép kiểm Linux', () => {
    const [src, res] = [tmp(), tmp()];
    const files = ['bin/codex', 'codex-path/rg', 'codex-resources/bwrap'];
    for (const dir of [src, codexDir(res)]) for (const f of files) write(path.join(dir, f), f);
    write(unpacked(res, 'node_modules', '@koromix', 'koffi-linux-x64', 'linux_x64', 'koffi.node'), 'x');
    expect(checkPackagedCodex(src, res, LINUX)).toEqual({ ok: true, packaged: files, problems: [] });
    expect(checkPackagedKoffi(res, LINUX)).toEqual([]);

    const windows = tmp();
    write(path.join(windows, 'app.asar.unpacked', CODEX_VENDOR_REL, 'bin', 'codex.exe'), 'x');
    write(unpacked(windows, 'node_modules', '@koromix', 'koffi-win32-x64', 'win32_x64', 'koffi.node'), 'x');
    expect(checkPackagedCodex(src, windows, LINUX).ok).toBe(false);
    expect(checkPackagedKoffi(windows, LINUX)).toHaveLength(1);
  });

  it('T-16-81, T-16-59: gói Linux có rg và bwrap của Codex thì phải kèm giấy phép của cả hai', () => {
    const [staged, res] = [tmp(), tmp()];
    write(path.join(staged, 'zod.txt'), 'MIT');
    for (const f of ['zod.txt', ...Object.values(RUNTIME_LICENSES)]) write(path.join(res, 'licenses', f), 'MIT');
    for (const f of ['codex-path/rg', 'codex-resources/bwrap']) write(path.join(codexDir(res), f), f);
    expect(checkPackagedLicenses(staged, res, LINUX)).toEqual(['thiếu ripgrep.txt', 'thiếu bubblewrap.txt']);
    for (const f of Object.values(LINUX.codexToolLicenses)) {
      write(path.join(res, 'licenses', f), 'x');
      expect(fs.existsSync(path.resolve(import.meta.dirname, '..', 'build', 'licenses', f)), f).toBe(true);
    }
    expect(checkPackagedLicenses(staged, res, LINUX)).toEqual([]);
  });
});
