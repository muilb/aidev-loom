// Ca đo thời gian, chạy sau và một mình (project `perf` ở vitest.config.ts, T-15-30).
import { describe, expect, it } from 'vitest';
import { redactSecrets, redactStablePrefix } from '../src/index.ts';

const j = (...p: string[]): string => p.join('');

describe('redactSecrets — thời gian (INV-12)', () => {
  it('INV-12: chuỗi dài không làm bộ che chậm bất thường (không neo đầu nhưng không backtrack bùng nổ)', () => {
    const blobs = ['A'.repeat(200_000), 'a_'.repeat(100_000), 'sk-'.repeat(60_000), 'eyJ'.repeat(60_000), 'token'.repeat(40_000),
      j('-----BEGIN ', 'PRIVATE KEY-----').repeat(7_000), `${j('-----BEGIN ', 'PRIVATE KEY-----')}${'+-'.repeat(100_000)}`,
      `https://${'a'.repeat(1_000_000)}`, `https://${'a@'.repeat(500_000)}`, 'a://'.repeat(250_000), `x://${'u:p@'.repeat(250_000)}`,
      `https://${'\\'.repeat(1_000_000)}`, `https:\\/\\/${'\\"'.repeat(500_000)}`, '1https://'.repeat(110_000), 'a:\\u002f\\u002f'.repeat(70_000),
      `${'sk-'.repeat(333)} `.repeat(1_000), j('gh', 'p_', 'A1b2C3d4'.repeat(5)).repeat(23_000), j('ey', 'J', 'a'.repeat(990), '.', 'b'.repeat(10), '.c1234').repeat(1_000)];
    const t0 = Date.now();
    for (const b of blobs) redactSecrets(b);
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});

describe('redactSecrets, redactStablePrefix — thời gian với chữ nhiều dòng (INV-12)', () => {
  it('INV-12: tiền tố lặp nhiều lần, cách nhau bằng khoảng trắng hay dính liền, vẫn nhanh', () => {
    const [gh, ant, jwt, gl] = [j('gh', 'p_'), j('sk', '-ant-'), j('ey', 'J'), j('gl', 'pat-')];
    const blobs = [`${gh} `.repeat(40_000), ant.repeat(30_000), `${jwt} `.repeat(50_000), `${jwt}a1B. `.repeat(25_000), `${gl}${'a1B'.repeat(8)}\n`.repeat(8_000),
      `${ant}${`aB3_${ant}`.repeat(18_000)}`, `${jwt}${'aB3 '.repeat(50_000)}`, `g${' '.repeat(199)}`.repeat(1_000), `g${'\\n'.repeat(100_000)}`, `${gh}${' '.repeat(200_000)}`,
      `Q1-${jwt}Zz9 `.repeat(10_000), `-${jwt}abc `.repeat(12_000), `${jwt}-sk-`.repeat(12_000), `${jwt}${'a1 B2 '.repeat(20_000)}`];
    for (const run of [redactSecrets, redactStablePrefix]) {
      const t0 = Date.now();
      for (const b of blobs) run(b);
      expect(Date.now() - t0).toBeLessThan(4000);
    }
  });
});

describe('redactSecrets, redactStablePrefix — thời gian với chữ thường gặp (INV-12)', () => {
  it('INV-12: log, đường dẫn, CSS có nhiều dấu gạch: thời gian tăng đều theo độ dài chữ', () => {
    const line = (i: number): string => `2027-01-01 [task-${i}] sk-build/disk-${i}/out-dir-name/a-b-c.js --flag-name=x npm_config_cache=/tmp/npm_${i} C:\\node_modules\\sk-tools-${i}\\x.js
.task-list--sk-item-${i} > .disk-usage-bar { margin-top: -${i % 9}px; --risk-level-high: var(--ask-me-${i}); }\n`;
    const text = (lines: number): string => Array.from({ length: lines }, (_, i) => line(i)).join('');
    for (const run of [redactSecrets, redactStablePrefix]) {
      const best = (s: string): number => Math.min(...[1, 2, 3].map(() => { const t0 = Date.now(); run(s); return Date.now() - t0; }));
      run(text(500)); // máy ảo JS dịch xong mã rồi mới đo
      const [small, large] = [best(text(2_000)), best(text(8_000))];
      expect(large).toBeLessThan(Math.max(small, 5) * 12);
      expect(large).toBeLessThan(1000);
    }
  });
});

describe('redactSecrets — thời gian khi có ký tự định dạng (INV-12)', () => {
  it('INV-12: 1 MB chữ có emoji ghép và khoá chen ký tự định dạng vẫn nhanh', () => {
    const key = j('gh', 'p_', 'A1b2C3d4'.repeat(5));
    let text = '';
    while (text.length < 1_000_000) text += `Tiếng Việt 日本語 비밀번호\u3164 👨\u200D👩\u200D👧 ${key.slice(0, 6)}\u200B${key.slice(6)}${key} `;
    const t0 = Date.now();
    const out = redactSecrets(text);
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(out).not.toContain(key.slice(-10));
    expect(out).toContain('👨\u200D👩\u200D👧');
  });
});
