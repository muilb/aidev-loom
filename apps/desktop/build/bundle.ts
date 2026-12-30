// Cấu hình esbuild của apps/desktop (ADR-001): main.cjs + preload.cjs (CJS, `external: electron`),
// engine.mjs (ESM, entry `@aidev/engine-host/utility-entry`, `better-sqlite3` external — ADR-005).
// Dùng chung cho build.ts và test bundle-release (README Phase 1 §8 Q6).
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BuildOptions } from 'esbuild';

export const DESKTOP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const OUT_DIR = path.join(DESKTOP_ROOT, 'out');

/** Entry engine trong utilityProcess do engine-host xuất (T-04-07); bundle thành out/engine.mjs. */
export const ENGINE_ENTRY = createRequire(import.meta.url).resolve('@aidev/engine-host/utility-entry');
/** Native (ADR-005): để ngoài bundle, nạp từ out/node_modules (build/native.ts). */
export const ENGINE_EXTERNAL = ['electron', 'better-sqlite3'];

export interface Variant {
  /** Bản đóng gói E2E: `__AIDEV_E2E__ = true` (móc Playwright). Bản phát hành: `false`, nhánh test bị loại. */
  e2e: boolean;
}

export type TargetName = 'main' | 'preload' | 'engine';

/**
 * Chuỗi chỉ có trong nhánh E2E — test bundle-release kiểm bản phát hành không chứa chuỗi nào trong số này. Hai biến env
 * cuối: engine bản E2E nhận kịch bản provider giả và `gh` giả qua đó (engine-host `e2e-deps.ts`, T-06-41).
 */
export const E2E_MARKERS = ['__aidevE2E', 'installE2eHooks', 'shellOpened', '__AIDEV_E2E__', 'AIDEV_E2E_FAKE_SCRIPT', 'AIDEV_E2E_GH', 'AIDEV_E2E_JEV_URL'] as const;

function common(v: Variant): BuildOptions {
  return {
    bundle: true,
    platform: 'node',
    target: 'node22',
    external: ['electron'],
    define: { __AIDEV_E2E__: v.e2e ? 'true' : 'false' },
    // Rút gọn đủ (tên, khoảng trắng, cú pháp): bản cài khó đọc ngược hơn, nhánh chết (`if (false) …`) bị bỏ. Không chặn hẳn
    // được việc đọc ngược. Tra stack trace của bản cài: build lại đúng commit đó với `--maps` (build.ts).
    minify: true,
    treeShaking: true,
    sourcemap: false,
    legalComments: 'none',
    logLevel: 'warning',
  };
}

export function bundleOptions(target: TargetName, v: Variant): BuildOptions {
  const src = (p: string): string => path.join(DESKTOP_ROOT, 'src', p);
  switch (target) {
    case 'main':
      return { ...common(v), entryPoints: [src('main/index.ts')], outfile: path.join(OUT_DIR, 'main.cjs'), format: 'cjs' };
    case 'preload':
      return { ...common(v), entryPoints: [src('preload/index.ts')], outfile: path.join(OUT_DIR, 'preload.cjs'), format: 'cjs' };
    case 'engine':
      return {
        ...common(v),
        entryPoints: [ENGINE_ENTRY],
        outfile: path.join(OUT_DIR, 'engine.mjs'),
        format: 'esm',
        external: ENGINE_EXTERNAL,
        // Phòng khi dependency CJS trong bundle gọi require() động (SDK — ADR-001).
        banner: {
          js: "import { createRequire as __aidevCreateRequire } from 'node:module'; const require = __aidevCreateRequire(import.meta.url);",
        },
      };
  }
}

export const TARGETS: readonly TargetName[] = ['main', 'preload', 'engine'];
