// AC-16-01 (T-16-05): màn dùng `useShell` / `useScreenLocation` không tạo vòng import.
// `screens/registry.ts` nạp lười component của màn; mọi thứ màn import từ khung (context.tsx, …) vì thế
// không được kéo `registry.ts` vào, trực tiếp hay gián tiếp (cùng điều `pnpm deps` no-circular kiểm).
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../src');
const REGISTRY = resolve(SRC, 'screens/registry.ts');

/** Mọi file nội bộ (import tĩnh, tương đối) mà `entry` kéo vào. */
function reachable(entry: string): Set<string> {
  const seen = new Set<string>();
  const stack = [entry];
  while (stack.length > 0) {
    const file = stack.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/^(?:import|export)[^'"]*?from\s+'(\.[^']+)'/gm)) {
      stack.push(resolve(dirname(file), m[1] as string));
    }
  }
  return seen;
}

describe('AC-16-01: khung không kéo registry màn vào (không vòng import)', () => {
  it.each(['shell/context.tsx', 'shell/layout-state.ts', 'screens/ids.ts', 'shell/audit/AuditKeyProvider.tsx'])('%s không với tới screens/registry.ts', (file) => {
    const files = reachable(resolve(SRC, file));
    expect(files.has(REGISTRY)).toBe(false);
  });
});
