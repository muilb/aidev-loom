// Bộ che secret (02 §5, INV-12): khoá dính liền chữ / số / `_` phía trước hoặc phía sau vẫn bị che; từ thường thì không.
import { describe, expect, it } from 'vitest';
import { REDACTED, redactSecrets } from '../src/index.ts';

// Secret giả ghép lúc chạy để cổng secret-scan không bắt nhầm.
const j = (...p: string[]): string => p.join('');
const KEYS: Record<string, string> = {
  'sk-ant': j('sk', '-ant-api03-', 'A1b2C3d4'.repeat(5)),
  'sk-proj': j('sk', '-proj-', 'Zz9Yy8Xx'.repeat(5)),
  'sk- chung': j('sk', '-', 'Ab3Cd4Ef5'.repeat(5)),
  ghp: j('gh', 'p_', 'A1b2C3d4'.repeat(5)),
  gho: j('gh', 'o_', 'A1b2C3d4'.repeat(5)),
  ghs: j('gh', 's_', 'A1b2C3d4'.repeat(5)),
  github_pat: j('github', '_pat_', 'A1b2C3d4_'.repeat(4)),
  glpat: j('gl', 'pat-', 'A1b2C3d4_-'.repeat(3)),
  xoxb: j('xo', 'xb-', '1234567890-abcdefghij'),
  AKIA: j('AK', 'IA', 'ABCDEFGH12345678'),
  aidst: j('aid', 'st_', '0a1b2c3d'.repeat(8)),
  JWT: j('ey', 'JhbGciOiJIUzI1NiJ9', '.', 'eyJzdWIiOiIxMjM0In0', '.', 'sigABCdef123'),
};

/** Đuôi khoá — phần chắc chắn không được còn trong output. */
const tail = (k: string): string => k.slice(-10);

const CONTEXTS: Record<string, (k: string) => string> = {
  'đứng riêng': (k) => `lỗi: ${k} hết hạn`,
  'dính chữ trước': (k) => `abc${k}`,
  'dính số trước': (k) => `123${k}`,
  'dính _ trước': (k) => `MY_${k}`,
  'dính chữ sau': (k) => `${k}xyz`,
  'dính chữ hoa sau': (k) => `${k}ZZZ`,
  'trong JSON': (k) => JSON.stringify({ msg: `bad ${k}`, nested: { v: `x${k}` } }),
  'trong URL': (k) => `https://example.test/api?key=${k}&other=1 https://example.test/p/${k}/q`,
  'dính chữ trong URL': (k) => `https://example.test/cb#access${k}`,
};

describe('redactSecrets — khoá dính chữ (INV-12)', () => {
  for (const [name, key] of Object.entries(KEYS)) {
    for (const [ctx, wrap] of Object.entries(CONTEXTS)) {
      it(`INV-12: ${name} — ${ctx} → bị che, idempotent`, () => {
        const once = redactSecrets(wrap(key));
        expect(once).not.toContain(tail(key));
        expect(once).toContain(REDACTED);
        expect(redactSecrets(once)).toBe(once);
      });
    }
  }

  it('INV-12: hai, ba khoá dính liền (mọi cặp loại khoá, kể cả cùng loại) → không còn đuôi khoá nào, idempotent', () => {
    for (const a of Object.values(KEYS)) {
      for (const b of Object.values(KEYS)) {
        for (const text of [`${a}${b}`, `${a}${b}${a}`, `x ${a}${b}\u200B${b} y`]) {
          const once = redactSecrets(text);
          for (const k of [a, b]) expect(once, text).not.toContain(tail(k));
          expect(redactSecrets(once)).toBe(once);
        }
      }
    }
    const ghp = KEYS['ghp'] ?? '';
    expect(redactSecrets(`lỗi ${ghp}${ghp} hết`)).toBe(`lỗi ${REDACTED} hết`);
  });

  it.each([
    ['GITHUB_ACCESS_TOKEN=abcd1234efgh', 'GITHUB_ACCESS_TOKEN=[REDACTED]'],
    ['DB_PASSWORD=hunter22', 'DB_PASSWORD=[REDACTED]'],
    ['CLIENT_SECRET: "abcd1234"', 'CLIENT_SECRET: "[REDACTED]"'],
    ['userPassword=hunter22', 'userPassword=[REDACTED]'],
    ['SECRET_KEY=abcd1234', 'SECRET_KEY=[REDACTED]'],
    ['ANTHROPIC_API_KEY=zzzzzzzzzzzz', 'ANTHROPIC_API_KEY=[REDACTED]'],
    ['{"npmAuthToken":"abcd1234"}', '{"npmAuthToken":"[REDACTED]"}'],
    ['x_Bearer abcdefghijkl', 'x_Bearer [REDACTED]'],
    ['KEY_sk-live-abcdefghij', 'KEY_[REDACTED]'],
    ['=sk-live-abcdefghij', '=[REDACTED]'],
    ['Authorization:Bearer abcdefghijkl', 'Authorization:Bearer [REDACTED]'],
  ])('INV-12: gán / header có tiền tố dính: %s', (input, expected) => {
    expect(redactSecrets(input)).toBe(expected);
    expect(redactSecrets(expected)).toBe(expected);
  });

  it.each([
    'model claude-x does not exist',
    'task-runner-implementation failed at disk-usage-monitor',
    'risk-assessment-report and kiosk-mode-settings',
    'p2/coord/task-10-13-contracts-cleanup-expected-sha',
    'desk-0123456789abcd',
    'ask-question-about-flask-sqlalchemy-integration',
    'laughs_and highs_lows ghp_short',
    'maxTokens: 4096, output_tokens=1234, token_count=5000, tokens: 12345',
    'the secretary said nonbasic understanding is fine',
    'AKIA alone, ASIAN market, AKIAshort',
    'eyJ is the base64 of {"',
    'xoxo-hugs',
    'github_pat_short',
  ])('INV-12: không che từ thường: %s', (text) => {
    expect(redactSecrets(text)).toBe(text);
  });

  describe('khoá riêng PEM', () => {
    const body = ['MIIEvQIBADANBgkqhkiG9w0BAQEFAASC', 'BKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj', 'Zk3+x/Tail=='];
    const pem = (kind: string, end = true, sep = '\n'): string =>
      [j('-----BEGIN ', kind, '-----'), ...body, ...(end ? [j('-----END ', kind, '-----')] : [])].join(sep);

    it.each(['PRIVATE KEY', 'RSA PRIVATE KEY', 'OPENSSH PRIVATE KEY', 'ENCRYPTED PRIVATE KEY', 'PGP PRIVATE KEY BLOCK'])('INV-12: %s → che cả khối, giữ chữ xung quanh', (kind) => {
      for (const sep of ['\n', '\r\n', '\\n', '\n+', '\n  ']) {
        const once = redactSecrets(`trước ${pem(kind, true, sep)} sau`);
        expect(once).toBe(`trước ${REDACTED} sau`);
        expect(redactSecrets(once)).toBe(once);
      }
    });

    it('INV-12: hai khoá liền nhau không nuốt phần ở giữa', () => {
      expect(redactSecrets(`${pem('PRIVATE KEY')}\ngiữa\n${pem('RSA PRIVATE KEY')}`)).toBe(`${REDACTED}\ngiữa\n${REDACTED}`);
    });

    it('INV-12: mất dòng END → vẫn che các dòng base64 dài', () => {
      for (const sep of ['\n', '\\n', '\n+']) {
        const once = redactSecrets(pem('PRIVATE KEY', false, sep));
        expect(once.startsWith(REDACTED)).toBe(true);
        expect(once).not.toContain(body[0]);
        expect(once).not.toContain(body[1]);
        expect(redactSecrets(once)).toBe(once);
      }
    });

    it('INV-12: khoá công khai, chứng chỉ, câu văn sau dòng BEGIN không bị che', () => {
      for (const kind of ['PUBLIC KEY', 'CERTIFICATE']) expect(redactSecrets(pem(kind))).toBe(pem(kind));
      expect(redactSecrets(`file bắt đầu bằng ${j('-----BEGIN ', 'PRIVATE KEY-----')} là khoá riêng`)).toBe(`file bắt đầu bằng ${REDACTED} là khoá riêng`);
    });
  });

  describe('địa chỉ có thông tin đăng nhập', () => {
    const tok = j('0123456789', 'abcdef'.repeat(5));
    const R = REDACTED;
    it.each([
      ['git clone https://alice:Hunter2pass@example.test/r.git', `git clone https://${R}@example.test/r.git`],
      [`https://${tok}@example.test/o/r`, `https://${R}@example.test/o/r`],
      ['token 16 ký tự: https://abcd1234efgh5678@example.test/x', `token 16 ký tự: https://${R}@example.test/x`],
      ['https://alice@example.test/org/repo', `https://${R}@example.test/org/repo`],
      ['ssh://deploy@example.test/r.git', `ssh://${R}@example.test/r.git`],
      ['https://x-access-token:abc123def456@example.test/o/r.git', `https://${R}@example.test/o/r.git`],
      ['postgres://app:s3cr%40t%3Ax@db.example.test:5432/main?ssl=1', `postgres://${R}@db.example.test:5432/main?ssl=1`],
      ['https://bob:pa:ss@word@example.test/p@x', `https://${R}@example.test/p@x`],
      [String.raw`https://u:pa'ss]{x\y:z@example.test/r`, `https://${R}@example.test/r`],
      ['"url":"https://u:pw12@[::1]:8080/a"', `"url":"https://${R}@[::1]:8080/a"`],
      ['remote=git+https://u:pw12@example.test/r', `remote=git+https://${R}@example.test/r`],
      ['(xem https://u:pw12@example.test)', `(xem https://${R}@example.test)`],
      ['https://a.test,https://u:pw12@b.test', `https://a.test,https://${R}@b.test`],
      ['1https://u:pw12@example.test/r', `1https://${R}@example.test/r`],
      ['x_9https://u:pw12@example.test/r', `x_9https://${R}@example.test/r`],
    ])('INV-12: %s → che phần giữa :// và @, giữ máy và đường dẫn', (input, expected) => {
      expect(redactSecrets(input)).toBe(expected);
      expect(redactSecrets(expected)).toBe(expected);
    });

    it('INV-12: dạng JSON đã thoát ký tự (`:\\/\\/`, `\\u002f`, mật khẩu có `\\\\` hay `\\"`) → che, giữ phần sau', () => {
      const cases: [unknown, string][] = [
        [{ url: 'https://u:pw12@example.test/r' }, `{"url":"https://${R}@example.test/r"}`],
        [{ url: String.raw`https://u:p\w"12@example.test/r` }, `{"url":"https://${R}@example.test/r"}`],
      ];
      for (const [value, expected] of cases) expect(redactSecrets(JSON.stringify(value))).toBe(expected);
      const escaped = [
        [String.raw`{"url":"https:\/\/u:pw12@example.test\/r"}`, String.raw`{"url":"https:\/\/${R}@example.test\/r"}`],
        [String.raw`{"url":"https:\u002f\u002fu:pw12@example.test\u002fr"}`, String.raw`{"url":"https:\u002f\u002f${R}@example.test\u002fr"}`],
        [String.raw`{"url":"https:\u002F\u002Fu:p\\w\"12@example.test"}`, String.raw`{"url":"https:\u002F\u002F${R}@example.test"}`],
        [String.raw`{"a":"https:\/\/example.test\/x","b":"y@z.test"}`, String.raw`{"a":"https:\/\/example.test\/x","b":"y@z.test"}`],
        [String.raw`{"a":"xem https:\/\/example.test\nbob@z.test"}`, String.raw`{"a":"xem https:\/\/example.test\nbob@z.test"}`],
      ];
      for (const [input, expected] of escaped) {
        expect(redactSecrets(input ?? '')).toBe(expected);
        expect(redactSecrets(expected ?? '')).toBe(expected);
      }
    });

    it.each([
      'gửi tới alice@example.test hoặc bob.smith+tag@mail.example.test',
      'git@example.test:org/repo.git và ssh://git@example.test/org/repo.git và https://git@example.test/r',
      'npm i @scope/pkg@1.2.3 rồi mở node_modules/@scope/pkg/index.js',
      'https://example.test/users/@alice/posts và https://example.test/p?mail=a@b.test#x@y',
      'https://example.test:8080/path và http://localhost:3000/users/@alice',
      'docs/@internal/readme.md',
      '{"a":"https://example.test","b":"y@z.test"}',
    ])('INV-12: không che: %s', (text) => {
      expect(redactSecrets(text)).toBe(text);
    });
  });
});
