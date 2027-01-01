// Bộ che secret (02 §5, INV-12): khoá dính liền chữ / số / `_` phía trước hoặc phía sau vẫn bị che; từ thường thì không.
import { describe, expect, it } from 'vitest';
import { REDACTED, redactSecrets, redactStablePrefix } from '../src/index.ts';
import { TOKENS as KEYS } from './secret-samples.ts';

// Secret giả ghép lúc chạy để cổng secret-scan không bắt nhầm.
const j = (...p: string[]): string => p.join('');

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

  it.each([
    'function open(token: string) {', 'function open(token: string): void {', 'const f = (password: string|null) => 1;', '{ token: string; apiKey: string[] }', 'type A = { secret: unknown }',
    'claimToken: number,', 'Promise<{ token: string }>', '(token:string)=>{', 'password: undefined', 'token: null }', 'secret: true', 'wait.token : null;', 'tài liệu: `token: string`, `(apiKey: string)`.',
  ])('khai báo kiểu không phải bí mật, giữ nguyên cả dấu ngoặc: %s', (text) => {
    expect(redactSecrets(text)).toBe(text);
  });

  it.each([
    ['password=string1', 'password=[REDACTED]'], ['password=stringent', 'password=[REDACTED]'], ['password=String', 'password=[REDACTED]'], ['PASSWORD=NULL', 'PASSWORD=[REDACTED]'],
    ['password=string)hunter22', 'password=[REDACTED]'], ['token=null-abcd', 'token=[REDACTED]'], ['token=true1234', 'token=[REDACTED]'], ['password: "string"', 'password: "[REDACTED]"'],
    ["secret: 'object'", "secret: '[REDACTED]'"], ['token=string|hunter22', 'token=[REDACTED]'], ['token=null|1234', 'token=[REDACTED]'], ['token: string.repeat(2)', 'token: [REDACTED]'],
    ['open(token: string) password=hunter22', 'open(token: string) password=[REDACTED]'], ['{token:string,password:hunter22}', '{token:string,password:[REDACTED]'],
  ])('INV-12: chỉ giống tên kiểu, hay nằm trong dấu nháy → vẫn che: %s', (input, expected) => {
    expect(redactSecrets(input)).toBe(expected);
    expect(redactSecrets(expected)).toBe(expected);
  });

  it.each([
    ['const password: string = "hunter22";', 'const password: string = "[REDACTED]";'], ["token: string|null = 'abcd1234'", "token: string|null = '[REDACTED]'"],
    ['(password:string="hunter22", n = 1) =>', '(password:string="[REDACTED]", n = 1) =>'], ['apiKey: string | undefined =\n  `abcd1234`;', 'apiKey: string | undefined =\n  `[REDACTED]`;'],
    ['password: (string | null) = "hunter22"', 'password: [REDACTED] | null) = "[REDACTED]"'], ['token: Secret<string> = "abcd1234"', 'token: [REDACTED] = "[REDACTED]"'],
    ['password: str = "hunter22"', 'password: str = "[REDACTED]"'], ["API_TOKEN: &'static str = \"abcd1234\"", "API_TOKEN: &'static str = \"[REDACTED]\""], ['password: string = hunter22', 'password: string = [REDACTED]'],
    ['password: string = "null"', 'password: string = "[REDACTED]"'],
  ])('INV-12: khai báo có kiểu kèm giá trị → lọc giá trị: %s', (input, expected) => {
    expect(redactSecrets(input)).toBe(expected);
    expect(redactSecrets(expected)).toBe(expected);
    for (let n = 0; n <= input.length; n++) expect(expected.startsWith(redactStablePrefix(input.slice(0, n)))).toBe(true);
  });

  const QUOTED = [
    ["'password' => 'hunter22'", "'password' => '[REDACTED]'"], ['password := "hunter22"', 'password := "[REDACTED]"'], ['var password string = "hunter22"', 'var password string = "[REDACTED]"'],
    ['if password == "hunter22" {', 'if password == "[REDACTED]" {'], ['secret !== `hunter22`', 'secret !== `[REDACTED]`'], ['token ||= ("hunter22")', 'token ||= ("[REDACTED]")'],
    ['"password": "ab,cd;ef\'gh"', '"password": "[REDACTED]"'], ['token:Secret="hunter22"', 'token:[REDACTED]"[REDACTED]"'], ['password: Map(x) = "hunter22"', 'password: [REDACTED] = "[REDACTED]"'],
    ['token = ["hunter22", "xy", \'ab]cd1234\'];', 'token = ["[REDACTED]", "xy", \'[REDACTED]\'];'], ['token: string[] = [\n  "hunter22",\n  "x y",\n  "abcd1234",\n], a = ["public99"]', 'token: string[] = [\n  "[REDACTED]",\n  "x y",\n  "[REDACTED]",\n], a = ["public99"]'],
    ['token:abcd1234=`hunter22', 'token:[REDACTED]'], ['password=hunter22[REDACTED]', 'password=[REDACTED]'],
  ] as const;

  it.each(QUOTED)('INV-12: chuỗi có nháy sau mọi dấu nối, cả trong danh sách → lọc: %s', (input, expected) => {
    expect(redactSecrets(input)).toBe(expected);
    expect(redactSecrets(expected)).toBe(expected);
    for (let n = 0; n <= input.length; n++) expect(expected.startsWith(redactStablePrefix(input.slice(0, n)))).toBe(true);
  });

  it.each([
    ['if (token === "password: hunter22") return', 'if (token === "[REDACTED] [REDACTED]") return'], ['secret: "password: hunter22"', 'secret: "[REDACTED] [REDACTED]"'],
    ['token: ["apiKey = abcd1234"]', 'token: ["[REDACTED] = [REDACTED]"]'], ['{"token":[{"id":7,"password":13572468,"user":"mui"}]}', '{"token":[{"id":7,"password":[REDACTED],"user":"mui"}]}'],
    ["secret => 'password' => 'hunter22'", "secret => '[REDACTED]' => '[REDACTED]'"], ["password = 'it\\'s12345'", "password = '[REDACTED]'"], ['password:Secret="mypassword"', 'password:[REDACTED]"[REDACTED]"'],
  ])('INV-12: cách gán nằm trong giá trị của cách gán khác → cả hai cùng lọc: %s', (input, expected) => {
    expect(redactSecrets(input)).toBe(expected);
    expect(redactSecrets(expected)).toBe(expected);
  });

  it('JSON, kể cả JSON nằm trong JSON, lọc xong vẫn đọc lại được và chỉ đổi giá trị', () => {
    const R = REDACTED;
    const cases = [
      [{ password: 'C:\\khoa\\', user: 'mui' }, { password: R, user: 'mui' }], [{ secret: 'a"bc\\"12', id: 7 }, { secret: R, id: 7 }], [{ token: ['abcd1\\', 'x', '"efgh2'], user: 'mui' }, { token: [R, 'x', R], user: 'mui' }],
      [{ text: 'const password: Secret = "abcd1\\\\";\nrun("x")' }, { text: `const password: ${R} = "${R}";\nrun("x")` }], [{ text: 'token = ["x", `http://h/?token=abcd1`]' }, { text: `token = ["x", \`${R}\`]` }], [{ text: 'mở "h?token=abcd1234" nhé' }, { text: `mở "h?token=${R}" nhé` }],
      [{ text: "apiKey => 'it\\'s12345', user" }, { text: `apiKey => '${R}', user` }], [{ text: 'password="abcd1234"' }, { text: `password="${R}"` }],
    ] as const;
    for (const [input, expected] of cases) {
      const text = JSON.stringify(input);
      expect(JSON.parse(redactSecrets(text)), text).toEqual(expected);
      expect(JSON.parse(redactSecrets(JSON.stringify({ line: text }))), text).toEqual({ line: JSON.stringify(expected) });
    }
  });

  it('INV-12: cùng chữ đó nằm trong JSON, một hay hai lớp nháy → cũng lọc', () => {
    for (const [input] of QUOTED) for (const text of [JSON.stringify(input), JSON.stringify(JSON.stringify({ input }))]) expect(redactSecrets(text), text).not.toMatch(/hunter22|cd1234|cd;ef/);
    expect(redactSecrets(JSON.stringify(JSON.stringify({ password: 'hun"ter22', user: 'mui' })))).toBe(JSON.stringify(JSON.stringify({ password: REDACTED, user: 'mui' })));
    expect(redactSecrets(JSON.stringify('const password:string="hunter22";\nrun()'))).toBe(JSON.stringify(`const password:string="${REDACTED}";\nrun()`));
  });

  it.each([
    'token := readToken()', 'password == input', 'token => token.trim()', "if (typeof token === 'string')", '"token": {"type": "string"}', 'password: "", user: "abcd1234"', 'password policy: "strict"',
    'token = [a, b]; x = ["abcd1234"]', 'secret name: "abcd1234"',
  ])('biểu thức, tên kiểu và chữ không phải giá trị → giữ nguyên: %s', (text) => expect(redactSecrets(text)).toBe(text));

  it.each(['let token: string | null = null;', 'password: string = ""', '(token: string) => "abcd1234"', 'token: string; const x = "abcd1234"', 'token: string, name = "abcd1234"', 'if (a) token: string == "abcd1234"'])(
    'khai báo có kiểu mà không có giá trị của nó → giữ nguyên: %s', (text) => expect(redactSecrets(text)).toBe(text));

  it.each(['p', 'o', 'u', 's', 'r'])('INV-12: khoá GitHub dạng gh%s_ → bị che, đứng riêng hay dính chữ trước', (kind) => {
    const key = j('gh', kind, '_', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8');
    expect(redactSecrets(`lỗi: ${key} hết hạn, MY_${key}`)).toBe(`lỗi: ${REDACTED} hết hạn, MY_${REDACTED}`);
  });

  it('INV-12: mọi loại khoá đứng ngay sau tên kiểu, dính hay cách, vẫn bị che', () => {
    for (const key of Object.values(KEYS)) {
      for (const text of [`token: string)${key}`, `token: string ${key}`, `password=null|${key}`, `secret: number=${key}`, `token: string = "${key}"`]) expect(redactSecrets(text), text).not.toContain(tail(key));
    }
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
