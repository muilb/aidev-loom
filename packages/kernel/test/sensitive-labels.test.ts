// T-12-46: danh sách nhạy cảm chỉ xem ở Settings (contracts `BUILTIN_SENSITIVE_PATTERNS`, F12 R15) khớp đúng danh sách
// mà guard so khớp (02 §7.3 bước 2).
import { BUILTIN_SENSITIVE_PATTERNS } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import type { PathEnv } from '../src/guard/paths.ts';
import { buildSensitiveSet, sensitiveName } from '../src/guard/sensitive.ts';

const env: PathEnv = { cwd: 'C:\\wt', home: 'C:\\Users\\dev', realpath: (p) => p };

describe('kernel/guard: nhãn nhạy cảm built-in', () => {
  it('nhãn của guard (cây, file, tên theo mẫu) đúng bằng BUILTIN_SENSITIVE_PATTERNS, cùng thứ tự', () => {
    const set = buildSensitiveSet({ home: 'C:\\Users\\dev', appData: 'C:\\Users\\dev\\AppData\\Roaming', aidevHome: 'C:\\aidev', worktree: 'C:\\aidev\\wt\\s1' }, env);
    const byName = [sensitiveName('.env'), sensitiveName('id.pem')];
    expect([...set.trees, ...set.files].map((x) => x.label).concat(byName.map(String))).toEqual([...BUILTIN_SENSITIVE_PATTERNS]);
  });
});
