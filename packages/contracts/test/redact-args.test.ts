// INV-12 (02 §5): giá trị của đối số dòng lệnh mang bí mật bị che, đối số thường giữ nguyên.
import { describe, expect, it } from 'vitest';
import { redactArgText, redactArgs } from '../src/index.ts';

const R = '[REDACTED]';

describe('redactArgs: danh sách đối số', () => {
  it.each<[string, string[], string[]]>([
    ['hai đối số riêng, giá trị ngắn', ['--token', 'abc', 'chạy'], ['--token', R, 'chạy']],
    ['cờ có tiền tố, giá trị có khoảng trắng', ['--db-password', 'a b "c"'], ['--db-password', R]],
    ['viết liền', ['--api-key=a b', '--apiKey=x'], [`--api-key=${R}`, `--apiKey=${R}`]],
    ['giá trị bắt đầu bằng gạch', ['--secret', '-a1b2c3'], ['--secret', R]],
    ['--header riêng', ['--header', 'X-Riêng: abc'], ['--header', R]],
    ['--header có tên thường', ['--header', 'X-Custom: abc def'], ['--header', `X-Custom: ${R}`]],
    ['--header viết liền', ['--header=Authorization: Token abc'], [`--header=Authorization: ${R}`]],
    ['-H của curl', ['-H', 'Cookie: a=b; c=d'], ['-H', `Cookie: ${R}`]],
    ['--Header viết hoa', ['--Header', 'X-A: b'], ['--Header', `X-A: ${R}`]],
    ['-H không có dấu cách sau tên', ['-H', 'X-Api-Key:abc'], ['-H', `X-Api-Key:${R}`]],
    ['-H viết dính', ['-HX-Api-Key: a b', '-HAuthorization:Bearer c'], [`-HX-Api-Key: ${R}`, `-HAuthorization:${R}`]],
    ['-H gộp với cờ khác', ['-sSH', 'X-A: b'], ['-sSH', `X-A: ${R}`]],
    ['cờ hỏi mà có dấu =', ['--ask-token=abc'], [`--ask-token=${R}`]],
    ['--use-…, --with-… có thể mang giá trị', ['--use-token', 'abc', '--with-password', 'x'], ['--use-token', R, '--with-password', R]],
    ['cả dòng lệnh trong một đối số', ['-c', 'mcp --token abc --port 1'], ['-c', `mcp --token ${R} --port 1`]],
  ])('che: %s', (_n, args, want) => {
    expect(redactArgs(args)).toEqual(want);
    expect(redactArgs(want)).toEqual(want);
  });

  it.each([
    [['--max-tokens', '4096', '--token-limit=100']], [['--no-password', 'chạy']], [['--token', '--verbose']], [['--password', '-v']],
    [['-H', 'tcp://may:2375']], [['--model', 'opus', '-y', '@scope/goi']], [['token', 'abc']], [['--cookie-jar', 'a.txt']], [['--headers', 'x']],
    [['-H', 'may:2375']], [['-H', 'may-1:2375/v1']], [['-Htcp://may:2375']], [['-h', 'X-A: b']], [['-Hmay:2375']],
    [['--show-token', 'chạy']], [['--ask-password', 'chạy']], [['--compass', 'bắc']], [['--oauth', 'x']], [['--compat', 'x']], [['--path', 'x']], [['--pass-through', 'x']], [['--public-key', 'x']],
  ])('giữ nguyên: %j', (args) => {
    expect(redactArgs(args)).toEqual(args);
  });

  it('đủ mọi tên bộ lọc đã có', () => {
    for (const n of ['api-key', 'access-token', 'refresh_token', 'auth-token', 'token', 'secret', 'secret-key', 'password', 'passwd', 'credential', 'authorization', 'cookie',
      'pass', 'pwd', 'passphrase', 'pat', 'auth', 'access-key', 'secret-access-key', 'private-key', 'db-pass', 'github_pat', 'awsAccessKey', 'TOKEN']) {
      expect(redactArgs([`--${n}`, 'x'])).toEqual([`--${n}`, R]);
    }
  });

  it('phần tử không phải chuỗi giữ nguyên', () => {
    expect(redactArgs(['--token', 5, null, { a: 1 }])).toEqual(['--token', 5, null, { a: 1 }]);
  });
});

describe('redactArgText: đối số nằm trong chữ', () => {
  it.each([
    ['chạy mcp --token abc --port 1', `chạy mcp --token ${R} --port 1`],
    [`mcp --password "a b\\"c" --x`, `mcp --password "${R}" --x`],
    [`mcp --password='a b' --x`, `mcp --password='${R}' --x`],
    ['curl --header "X-Custom: a b" url', `curl --header "X-Custom: ${R}" url`],
    ['curl --header Authorization: Token abc url', `curl --header Authorization: Token ${R} url`],
    [`curl -H 'X-A: b' url`, `curl -H 'X-A: ${R}' url`],
    [`curl -H 'X-A:b c' url`, `curl -H 'X-A:${R}' url`],
    ['curl -H X-A:b -H Authorization:Bearer c url', `curl -H X-A:${R} -H Authorization:Bearer ${R} url`],
    ['curl -HX-A:b url', `curl -HX-A:${R} url`],
    [`curl -sH"X-A: b c" url`, `curl -sH"X-A: ${R}" url`],
    [`curl -H"X-A: b c" url`, `curl -H"X-A: ${R}" url`],
    ['curl --HEADER "X-A: b c" url', `curl --HEADER "X-A: ${R}" url`],
    [`mcp '--token=a b' '-HX-A: b c' --x`, `mcp '--token=${R}' '-HX-A: ${R}' --x`],
    ['mcp --db-pass a --show-token chạy --use-token b', `mcp --db-pass ${R} --show-token chạy --use-token ${R}`],
    ['mcp --to\u200Bken abc', `mcp --to\u200Bken ${R}`],
  ])('che: %s', (text, want) => {
    expect(redactArgText(text)).toBe(want);
    expect(redactArgText(want)).toBe(want);
  });

  it('mảng đối số ghi thành JSON một, hai lớp và có xuống dòng: chỉ mất giá trị, vẫn đọc được bằng JSON', () => {
    const args = ['--token', 'a"b\\c d', '--pat=e f"g', '-HX-A: h i', '--header', 'X-Custom: q"r', '--model', 'opus'];
    const want = ['--token', R, `--pat=${R}`, `-HX-A: ${R}`, '--header', `X-Custom: ${R}`, '--model', 'opus'];
    expect(JSON.parse(redactArgText(JSON.stringify({ args })))).toEqual({ args: want });
    expect(JSON.parse(redactArgText(JSON.stringify({ args }, null, 2)))).toEqual({ args: want });
    const twice = JSON.parse(redactArgText(JSON.stringify({ msg: JSON.stringify({ args }) }))) as { msg: string };
    expect(JSON.parse(twice.msg)).toEqual({ args: want });
  });

  it.each(['--max-tokens 4096 --token-limit 5', '--token --verbose', 'cờ --header', '-H tcp://may', 'my--token abc', '-H may:2375', 'mcp --show-token chạy', '"--show-token","chạy"', '"--model","opus"'])('giữ nguyên: %s', (text) => {
    expect(redactArgText(text)).toBe(text);
  });

  it('chuỗi dài cố ý làm chậm vẫn xong nhanh', () => {
    const t0 = Date.now();
    for (const s of ['--token '.repeat(50_000), `--token "${'\\'.repeat(200_000)}`, `--${'a-'.repeat(200_000)}`, '--token "'.repeat(50_000), `--header ${'a'.repeat(400_000)}`, `--token${' '.repeat(200_000)}`, '-H X-A:'.repeat(50_000), `-H${'a'.repeat(400_000)}`, `--show-${'a-'.repeat(200_000)}`, '"--token='.repeat(50_000), '"-H'.repeat(100_000)]) redactArgText(s);
    expect(Date.now() - t0).toBeLessThan(5_000);
  });
});
