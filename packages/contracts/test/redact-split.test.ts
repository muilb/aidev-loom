// Bộ che secret với chữ tự xuống dòng (INV-12): khoá nằm trên nhiều dòng được che như khoá liền, chữ đứng quanh nó giữ nguyên.
import { describe, expect, it } from 'vitest';
import { REDACTED, redactSecrets, redactStablePrefix } from '../src/index.ts';
import { rng } from './rng.ts';

const j = (...p: string[]): string => p.join('');
const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const ALNUM = `${LOWER}${LOWER.toUpperCase()}0123456789`;
const HEX = '0123456789abcdef';
const next = rng(20270101);
const int = (n: number): number => Math.floor(next() * n);
const pick = (from: string, n: number): string => Array.from({ length: n }, () => from[int(from.length)] ?? '').join('');

/** Khoá giả đúng độ dài thật: tiền tố và phần ngẫu nhiên. */
const KEYS: Record<string, () => [lead: string, body: string]> = {
  ghp: () => [j('gh', 'p_'), pick(ALNUM, 36)],
  github_pat: () => [j('github', '_pat_'), `${pick(ALNUM, 22)}_${pick(ALNUM, 59)}`],
  glpat: () => [j('gl', 'pat-'), pick(`${ALNUM}-_`, 20)],
  'sk-ant': () => [j('sk', '-ant-'), `api03-${pick(`${ALNUM}-_`, 93)}AA`],
  'sk-proj': () => [j('sk', '-proj-'), pick(`${ALNUM}-_`, 156)],
  xoxb: () => [j('xo', 'xb-'), `${pick('0123456789', 12)}-${pick('0123456789', 13)}-${pick(ALNUM, 24)}`],
  AKIA: () => [j('AK', 'IA'), pick('ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', 16)],
  'sk- cũ': () => [j('s', 'k-'), pick(ALNUM, 48)],
  stripe: () => [j('sk', '_live_'), pick(ALNUM, 24)],
  npm: () => [j('np', 'm_'), pick(ALNUM, 36)],
  google: () => [j('AI', 'za'), pick(`${ALNUM}-_`, 35)],
  aidst: () => [j('aid', 'st_'), pick(HEX, 64)],
  JWT: () => [j('ey', 'J'), `${pick(ALNUM, 33)}.eyJ${pick(ALNUM, 90)}.${pick(`${ALNUM}-_`, 43)}`],
};
const BREAKS = ['\n', '\r\n', ' ', '\n    ', '\t', '\\n', '\\r\\n', ' \u200B\n'];

/** Chen `gap` vào `n` chỗ bất kỳ của chữ. */
function breakUp(text: string, gap: string, n: number): string {
  const at = new Set(Array.from({ length: n }, () => 1 + int(text.length - 1)));
  return text.split('').map((c, i) => (at.has(i) ? `${gap}${c}` : c)).join('');
}
/** Một đoạn 8 ký tự liền nhau của phần ngẫu nhiên còn trong chữ. */
const leftover = (out: string, body: string): boolean => Array.from({ length: body.length - 7 }, (_, i) => body.slice(i, i + 8)).some((run) => out.includes(run));

describe('redactSecrets — khoá nằm trên nhiều dòng (INV-12)', () => {
  // Mẫu sinh theo hạt giống nên số này không đổi giữa các lần chạy.
  const SURE = new Set(['ghp', 'github_pat', 'AKIA', 'aidst', 'xoxb', 'sk- cũ', 'npm', 'google']);
  for (const [name, make] of Object.entries(KEYS)) {
    it(`INV-12: ${name} ngắt ở một tới bốn chỗ bất kỳ → che cả khoá, chữ quanh nó giữ nguyên, che lần hai không đổi`, () => {
      let missed = 0;
      const total = 400;
      for (let i = 0; i < total; i++) {
        const [lead, body] = make();
        const text = breakUp(`${lead}${body}`, BREAKS[i % BREAKS.length] ?? '\n', 1 + (i % 4));
        const out = redactSecrets(`lỗi: ${text} hết hạn`);
        if (leftover(out, body)) missed += 1;
        expect(out.startsWith('lỗi: ') && out.endsWith(' hết hạn'), JSON.stringify(out)).toBe(true);
        expect(redactSecrets(out)).toBe(out);
      }
      expect(missed).toBeLessThanOrEqual(SURE.has(name) ? 1 : total / 50);
    });
  }

  it.each(Object.entries(KEYS))('INV-12: %s viết thành các cụm đều nhau, cụm đầu có thể ngắn hơn → che cả khoá, câu sau giữ nguyên', (_name, make) => {
    let missed = 0;
    for (const size of [4, 5, 8, 12, 16, 24]) {
      for (let i = 0; i < 40; i++) {
        const [lead, body] = make();
        const head = i % 2 ? size : 1 + int(size);
        const key = `${lead}${body}`;
        const lines = [key.slice(0, head), ...(key.slice(head).match(new RegExp(`.{1,${size}}`, 'g')) ?? [])];
        const out = redactSecrets(`lỗi: ${lines.join(i % 3 ? '\n' : ' ')}, hết hạn rồi`);
        if (leftover(out.replace(/\s/g, ''), body)) missed += 1;
        expect(out.endsWith(', hết hạn rồi'), JSON.stringify(out)).toBe(true);
      }
    }
    expect(missed).toBeLessThanOrEqual(4);
  });

  it('INV-12: cụm thứ hai đọc như một tên, các cụm sau vẫn đều nhau → che cả khoá', () => {
    const key = [j('sk', '-ant-api03'), '-qKzOggBepx4', 'Qx0ZVHTe3UPs', '4OcuKirYe3e-', 'PzguF8CYO-Jm', '4MxNAWnV4GTf'];
    expect(redactSecrets(key.join('\n'))).toBe(REDACTED);
  });

  it('INV-12: dòng cắt đều ở cột cố định, trong JSON và trong khối thụt lề → che cả khoá', () => {
    const key = j('sk', '-ant-api03-', 'A1b2C3d4_Xy9'.repeat(8));
    const lines = key.match(/.{1,40}/g) ?? [];
    expect(redactSecrets(lines.join('\n'))).toBe(REDACTED);
    expect(redactSecrets(lines.map((l) => `    ${l}`).join('\n'))).toBe(`    ${REDACTED}`);
    expect(redactSecrets(JSON.stringify({ out: lines.join('\n'), ok: true }))).toBe(`{"out":"${REDACTED}","ok":true}`);
  });

  it('INV-12: hai khoá liền nhau, mỗi khoá nằm trên hai dòng → che cả hai', () => {
    const [a, b] = [j('gh', 'p_', 'A1b2C3d4x'.repeat(4)), j('AK', 'IA', 'ABCDEFGH12345678')];
    const half = (k: string): string => `${k.slice(0, 11)}\n${k.slice(11)}`;
    for (const sep of ['', '\n', ' ']) {
      const out = redactSecrets(`${half(a)}${sep}${half(b)} xong`);
      expect(out.replaceAll(REDACTED, '').trim(), JSON.stringify(sep)).toBe('xong');
    }
  });
});

describe('redactSecrets — chữ thường đứng sau khoá hay tiền tố không bị che nhầm', () => {
  const AFTER = [
    'hết hạn từ hôm qua', 'is not valid for this host', '3f2a91c and 77ef5603f4dfd1eed200cce7e9aebf32af63802e', '123e4567-e89b-12d3-a456-426614174000',
    'packages/contracts/src/redact.ts:12', 'C:\\Users\\name\\notes', 'refetchOnReconnect: false', 'user: alice', 'v1.20.3 2027-01-01 08:12', 'nguồn trên máy này', 'foo_bar(baz)', 'this that with from some more text here', 'import export string number',
    'パスワードは正しいです', 'README.md CHANGELOG', '1767225600000 1767225600001', 'https://example.test/a/b',
  ];
  it.each(Object.entries(KEYS))('%s liền một mạch, rồi chữ thường → chỉ khoá bị che', (_name, make) => {
    for (const after of AFTER) {
      for (const gap of [' ', '\n', '\n\n']) expect(redactSecrets(`x ${make().join('')}${gap}${after}`)).toBe(`x ${REDACTED}${gap}${after}`);
    }
  });
  it.each(Object.entries(KEYS))('chỉ có tiền tố %s, rồi chữ thường → không đổi', (_name, make) => {
    for (const after of AFTER) expect(redactSecrets(`bắt đầu bằng ${make()[0]} ${after}`)).toBe(`bắt đầu bằng ${make()[0]} ${after}`);
  });
  it('khoá ngắn hơn cỡ thường gặp, rồi một từ có dấu hay một tên có gạch dưới → chỉ khoá bị che', () => {
    const short = j('gh', 'p_', 'A1b2C3d4x'.repeat(3));
    for (const after of ['Ng7Kx2ười', 'x9Kq2_id = 1']) expect(redactSecrets(`${short}\n${after}`)).toBe(`${REDACTED}\n${after}`);
  });
  it('khoá đã đủ dài hay chưa thành dãy cụm đều → không lấy thêm chữ đứng sau', () => {
    const body = `api03-${'A1b2C3d4x'.repeat(11)}`;
    const ant = j('sk', '-ant-', body.slice(0, 101));
    expect(redactSecrets(`${ant} e2eB unitA`)).toBe(`${REDACTED} e2eB unitA`);
    const short = j('sk', '-ant-', 'A1b2C3d4x'.repeat(3));
    expect(redactSecrets(`${short} refetchOnWindowFocusAndReconnectSoon xong`)).toBe(`${REDACTED} refetchOnWindowFocusAndReconnectSoon xong`);
    const four = j('sk', '_live_', 'A1b2C3d4'.repeat(3)).match(/.{4}/g)?.join(' ') ?? '';
    expect(redactSecrets(`${four} that next`)).toBe(`${REDACTED} that next`);
  });
  it('tiền tố nằm giữa một từ → không đổi', () => {
    const text = `a${j('gh', 'p_')}A1b2C3\nd4A1b2C3d4A1b2C3d4`;
    expect(redactSecrets(text)).toBe(text);
  });
});

describe('redactStablePrefix — khoá nằm trên nhiều dòng khi chữ hiện dần (INV-12)', () => {
  it.each(Object.entries(KEYS))('INV-12: %s → phần đã hiện luôn là phần đầu của bản che cuối', (name, make) => {
    for (let i = 0; i < 12; i++) {
      const text = `lỗi: ${breakUp(make().join(''), BREAKS[i % BREAKS.length] ?? '\n', 1 + (i % 3))}${i % 2 ? '' : `. Rồi ${make().join('')}`}. Hết hạn ngay`;
      const final = redactSecrets(text);
      for (let n = 0; n <= text.length; n++) {
        const shown = redactStablePrefix(text.slice(0, n));
        if (!final.startsWith(shown)) expect.fail(`${name}, cắt ở ${n}: ${JSON.stringify(shown)}`);
      }
    }
  });
  it('chữ sau khoá đã xong vẫn hiện tiếp, không bị giữ lại; khoá không biết trước độ dài thì chỉ chờ vài chữ', () => {
    const short = j('sk', '-ant-', 'A1b2C3d4x'.repeat(4));
    expect(redactStablePrefix(`x ${short} is not valid for this host ask again`)).toBe(`x ${REDACTED} is not valid for this host ask`);
    expect(redactStablePrefix(`x ${j('gh', 'p_', 'A1b2C3d4x'.repeat(4))} hết hạn từ hôm`)).toBe(`x ${REDACTED} hết hạn từ`);
  });
});
