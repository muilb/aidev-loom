// Ca đo thời gian, chạy sau và một mình (project `perf` ở vitest.config.ts, T-15-30).
import { describe, expect, it } from 'vitest';
import { redactSecrets } from '../src/index.ts';

const j = (...p: string[]): string => p.join('');

describe('redactSecrets — thời gian (INV-12)', () => {
  it('INV-12: chuỗi dài không làm bộ che chậm bất thường (không neo đầu nhưng không backtrack bùng nổ)', () => {
    const blobs = ['A'.repeat(200_000), 'a_'.repeat(100_000), 'sk-'.repeat(60_000), 'eyJ'.repeat(60_000), 'token'.repeat(40_000),
      j('-----BEGIN ', 'PRIVATE KEY-----').repeat(7_000), `${j('-----BEGIN ', 'PRIVATE KEY-----')}${'+-'.repeat(100_000)}`,
      `https://${'a'.repeat(1_000_000)}`, `https://${'a@'.repeat(500_000)}`, 'a://'.repeat(250_000), `x://${'u:p@'.repeat(250_000)}`];
    const t0 = Date.now();
    for (const b of blobs) redactSecrets(b);
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});
