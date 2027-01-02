// Mỗi loại khoá mà bộ che nhận ra một mẫu giả. Ghép lúc chạy để cổng secret-scan không bắt nhầm.
const j = (...p: string[]): string => p.join('');

export const TOKENS: Record<string, string> = {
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
  stripe: j('sk', '_live_', 'A1b2C3d4'.repeat(3)),
  whsec: j('wh', 'sec_', 'A1b2C3d4'.repeat(4)),
  npm: j('np', 'm_', 'A1b2C3d4'.repeat(4), 'x9Y8'),
  google: j('AI', 'za', 'A1b2C3d4'.repeat(4), '_-z'),
  gocspx: j('GOC', 'SPX-', 'A1b2C3d4'.repeat(3), '_-z9'),
  aidst: j('aid', 'st_', '0a1b2c3d'.repeat(8)),
  JWT: j('ey', 'JhbGciOiJIUzI1NiJ9', '.', 'eyJzdWIiOiIxMjM0In0', '.', 'sigABCdef123'),
};

/** Các dạng bị che khác: theo chữ đứng trước, trong địa chỉ, và khối khoá riêng. */
export const PHRASES: Record<string, string> = {
  Bearer: j('Bearer ', 'Ab3Cd4Ef5'.repeat(4)),
  'key: value': j('password: ', 'Hunter2', 'pass', 'Zz9Yy8'),
  'địa chỉ': j('https://alice:', 'Hunter', '2pass', '@example.test/r.git'),
  PEM: j('-----BEGIN ', 'RSA PRIVATE KEY-----\n', `${'A1b2C3d4'.repeat(5)}\n`.repeat(2), '-----END ', 'RSA PRIVATE KEY-----'),
};
