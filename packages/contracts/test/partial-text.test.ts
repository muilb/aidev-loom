// Chữ dở (02 §5 "Chữ dở", §11; F03 R4c): phần đã ổn định không bao giờ hiện thứ mà bản cuối sẽ che, kể cả khi khoá bị
// cắt giữa hai mẩu chữ; bản vá ghép lại đúng chữ; event topic không phải mục transcript.
import { describe, expect, it } from 'vitest';
import {
  AgentEventSchema,
  PARTIAL_TEXT_LIMITS,
  REDACTED,
  SessionTopicEventSchema,
  TranscriptItemSchema,
  applyPartialTextPatch,
  partialTextPatch,
  redactSecrets,
  redactStablePrefix,
  stableRedactCut,
} from '../src/index.ts';
import { rng } from './rng.ts';

// Secret giả ghép lúc chạy để cổng secret-scan không bắt nhầm.
const j = (...p: string[]): string => p.join('');
const KEYS = [
  j('sk', '-ant-api03-', 'A1b2C3d4'.repeat(5)),
  j('sk', '-', 'Ab3Cd4Ef5'.repeat(5)),
  j('gh', 'p_', 'A1b2C3d4'.repeat(5)),
  j('github', '_pat_', 'A1b2C3d4_'.repeat(4)),
  j('xo', 'xb-', '1234567890-abcdefghij'),
  j('AK', 'IA', 'ABCDEFGH12345678'),
  j('ey', 'JhbGciOiJIUzI1NiJ9', '.', 'eyJzdWIiOiIxMjM0In0', '.', 'sigABCdef123'),
];
const PEM_BODY = ['MIIEowIBAAKCAQEAx1y2z3', 'Q'.repeat(64), 'abc='].join('\n');
const PEM = j('-----BEGIN ', 'RSA PRIVATE KEY-----\n', PEM_BODY, '\n-----END ', 'RSA PRIVATE KEY-----');

/** Câu trả lời mẫu: khoá đủ loại, header Bearer, gán `password`, khối khoá riêng, chữ Việt và emoji (surrogate). */
const SAMPLES: string[] = [
  ...KEYS.map((k) => `Khoá của bạn là ${k} — đừng chia sẻ.\nXong.`),
  ...KEYS.map((k) => `curl -H "Authorization: Bearer ${k}" https://example.test/api`),
  `Cấu hình:\npassword = hunter2hunter2\napi_key: "${KEYS[0] ?? ''}" 🙂 hết`,
  `Đây là khoá riêng:\n${PEM}\nvà một câu sau đó.`,
  `Hai khối:\n${PEM}\nở giữa\n${PEM}\nhết`,
  `Clone bằng https://alice:Hunter2pass@example.test/r.git rồi ssh://git@example.test/r và https://${j('0123456789', 'abcdef'.repeat(5))}@example.test/x\nhết`,
  `Chứng chỉ không bị che:\n-----BEGIN CERTIFICATE-----\n${'A'.repeat(70)}\n-----END CERTIFICATE-----\nxong`,
];

const PIECES = ['a', 'Z', '7', ' ', '\n', '-', '_', '.', ':', '=', '"', ',', 'sk-', 'ghp_', 'Bearer ', 'token=', 'password: ',
  'A1b2C3d4A1b2C3d4', '-----BEGIN ', 'RSA PRIVATE KEY-----', '-----END RSA PRIVATE KEY-----', 'eyJ', '🙂', 'https://', '@', 'alice:Hunter2pass', '/'];

function randomTail(next: () => number): string {
  let s = '';
  const n = Math.floor(next() * 12);
  for (let i = 0; i < n; i++) s += PIECES[Math.floor(next() * PIECES.length)] ?? '';
  return s;
}

describe('chữ dở — phần ổn định của bộ che secret (02 §5, F03 R4c)', () => {
  it('AC-03-17: mọi điểm cắt của câu trả lời mẫu → phần hiện là phần đầu của bản che cuối, không lộ đuôi khoá nào', () => {
    for (const full of SAMPLES) {
      const final = redactSecrets(full);
      for (let n = 0; n <= full.length; n++) {
        const shown = redactStablePrefix(full.slice(0, n));
        expect(final.startsWith(shown), `cắt ở ${n}: ${JSON.stringify(shown)}`).toBe(true);
        for (const k of KEYS) if (!final.includes(k.slice(-8))) expect(shown).not.toContain(k.slice(-8));
      }
    }
  });

  it('AC-03-17: viết tiếp bằng chữ ngẫu nhiên (khoá, Bearer, gán, khối khoá riêng) → phần đã hiện không bao giờ đổi', () => {
    const next = rng(20261226);
    for (let round = 0; round < 3000; round++) {
      const raw = randomTail(next) + randomTail(next);
      const shown = redactStablePrefix(raw);
      for (let k = 0; k < 5; k++) {
        const later = redactSecrets(raw + randomTail(next));
        expect(later.startsWith(shown), `${JSON.stringify(raw)} → ${JSON.stringify(shown)} / ${JSON.stringify(later)}`).toBe(true);
      }
    }
  });

  it('AC-03-17: khoá bị cắt giữa hai mẩu → chưa hiện mẩu nào của khoá cho tới khi khoá trọn và đã được che', () => {
    const key = KEYS[2] ?? '';
    const head = `token cũ: ${key.slice(0, 6)}`;
    expect(redactStablePrefix(head)).toBe('token cũ:');
    expect(redactStablePrefix(`${head}${key.slice(6)} hết`)).toBe(`token cũ: ${REDACTED}`);
  });

  it('INV-12: khoá có ký tự định dạng chen giữa (U+FEFF, U+200B) bị cắt ở mọi chỗ → không mẩu nào của khoá hiện ra', () => {
    const key = KEYS[2] ?? '';
    for (const c of ['\uFEFF', '\u200B', '\u3164']) {
      const hidden = `${key.slice(0, 6)}${c}${key.slice(6)}`;
      for (let n = 0; n <= hidden.length; n++) expect(redactStablePrefix(`token cũ: ${hidden.slice(0, n)}`)).toBe('token cũ:');
      expect(redactStablePrefix(`token cũ: ${hidden} hết`)).toBe(`token cũ: ${REDACTED}`);
    }
  });

  it('INV-12: địa chỉ có mật khẩu bị cắt giữa hai mẩu → không mẩu nào của mật khẩu hiện ra', () => {
    const url = `https://alice:${j('Hunter', '2pass')}@example.test/r.git`;
    for (let n = 0; n <= url.length; n++) expect(redactStablePrefix(`clone ${url.slice(0, n)}`)).toBe('clone');
    expect(redactStablePrefix(`clone ${url} xong`)).toBe(`clone https://${REDACTED}@example.test/r.git`);
  });

  it('khối khoá riêng chưa có dòng END → giữ từ dòng BEGIN; dòng BEGIN bị cắt giữa chừng cũng giữ', () => {
    const open = `trước\n${PEM.slice(0, 60)}`;
    expect(redactStablePrefix(open)).toBe('trước');
    expect(redactStablePrefix('trước\n-----BEGIN RSA PRIV')).toBe('trước');
    expect(redactStablePrefix(`trước\n${PEM}\nsau đó`)).toBe(`trước\n${REDACTED}\nsau`);
  });

  it('khối không phải khoá riêng (chứng chỉ) → không giữ lại sau khi đủ chữ để biết', () => {
    const cert = `x\n-----BEGIN CERTIFICATE-----\n${'A'.repeat(70)}\nnữa`;
    expect(stableRedactCut(cert)).toBe(cert.length - '\nnữa'.length);
  });

  it('chưa có khoảng trắng nào → chưa hiện gì; khoảng trắng cuối không hiện trước chữ sau nó', () => {
    expect(redactStablePrefix('Xin')).toBe('');
    expect(redactStablePrefix('Xin chào ')).toBe('Xin chào');
    expect(redactStablePrefix('Xin chào\n\nb')).toBe('Xin chào');
  });
});

describe('chữ dở — bản vá {from, text} (02 §11)', () => {
  it('AC-03-18: ghép lần lượt các bản vá → đúng phần đã hiện ở mỗi bước, cả khi bản che gộp lại và có emoji', () => {
    const full = SAMPLES.join('\n');
    let sent = '';
    let shown = '';
    for (let n = 0; n <= full.length; n += 7) {
      const next = redactStablePrefix(full.slice(0, n));
      const patch = partialTextPatch(sent, next);
      if (!patch) continue;
      const applied = applyPartialTextPatch(shown, patch);
      expect(applied).toBe(next);
      shown = applied ?? '';
      sent = next;
    }
  });

  it('không đổi → không có bản vá; không cắt giữa cặp surrogate; mất bản vá (from vượt độ dài) → null', () => {
    expect(partialTextPatch('abc', 'abc')).toBeNull();
    expect(partialTextPatch('a\u{1F642}', 'a\u{1F643}')).toEqual({ from: 1, text: '\u{1F643}' });
    expect(applyPartialTextPatch('ab', { from: 5, text: 'x' })).toBeNull();
  });
});

describe('chữ dở — event topic `session:<id>` (02 §11)', () => {
  const base = { stepRunId: '01JABCDEFGHJKMNPQRSTVWXYZ0', turn: 1, block: 0 };

  it('AC-03-18: text_partial / text_partial_end hợp lệ; lý do lạ, chữ quá trần, khoá thừa → bị từ chối', () => {
    expect(SessionTopicEventSchema.safeParse({ type: 'text_partial', ...base, seq: 1, from: 0, text: 'Xin' }).success).toBe(true);
    for (const reason of ['final', 'discarded', 'stopped', 'failed']) {
      expect(SessionTopicEventSchema.safeParse({ type: 'text_partial_end', ...base, reason }).success).toBe(true);
    }
    expect(SessionTopicEventSchema.safeParse({ type: 'text_partial_end', ...base, reason: 'done' }).success).toBe(false);
    const big = 'x'.repeat(PARTIAL_TEXT_LIMITS.maxChars + 1);
    expect(SessionTopicEventSchema.safeParse({ type: 'text_partial', ...base, seq: 1, from: 0, text: big }).success).toBe(false);
    expect(SessionTopicEventSchema.safeParse({ type: 'text_partial', ...base, seq: 1, from: 0, text: 'x', ts: 1 }).success).toBe(false);
  });

  it('AC-03-18: chữ dở không phải AgentEvent, không phải mục transcript (không ghi được vào transcript)', () => {
    const partial = { type: 'text_partial', ...base, seq: 1, from: 0, text: 'Xin' };
    expect(AgentEventSchema.safeParse(partial).success).toBe(false);
    expect(TranscriptItemSchema.safeParse(partial).success).toBe(false);
    expect(TranscriptItemSchema.safeParse({ type: 'text_partial', text: 'Xin' }).success).toBe(false);
  });
});
