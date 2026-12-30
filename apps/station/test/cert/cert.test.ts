import { X509Certificate, createPrivateKey } from 'node:crypto';
import { CertFingerprintSchema } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { certFingerprint, createStationCert } from '../../src/cert/index.ts';
import { oid, time, unsigned, utf8 } from '../../src/cert/der.ts';

const hex = (b: Buffer): string => b.toString('hex');

describe('AC-17-20 (phần trạm): chứng chỉ trạm tự tạo', () => {
  const now = Date.UTC(2026, 11, 29, 3, 4, 5);

  it('Node đọc được, tự ký đúng bằng khoá của nó, hạn 10 năm và lùi một ngày', () => {
    const made = createStationCert(now);
    const cert = new X509Certificate(made.certPem);
    expect(cert.verify(cert.publicKey)).toBe(true);
    expect(cert.checkPrivateKey(createPrivateKey(made.keyPem))).toBe(true);
    expect(cert.publicKey.asymmetricKeyDetails).toMatchObject({ namedCurve: 'prime256v1' });
    expect(new Date(cert.validFrom).getTime()).toBe(Date.UTC(2026, 11, 28, 3, 4, 5));
    expect(new Date(cert.validTo).getUTCFullYear()).toBe(2036);
    expect(cert.ca).toBe(false);
  });

  it('dấu nhận dạng đúng dạng chung với app, khớp dấu Node tính; mỗi lần tạo một dấu khác', () => {
    const made = createStationCert(now);
    expect(CertFingerprintSchema.parse(made.fingerprint)).toBe(new X509Certificate(made.certPem).fingerprint256.replaceAll(':', '').toLowerCase());
    expect(certFingerprint(made.certPem)).toBe(made.fingerprint);
    expect(createStationCert(now).fingerprint).not.toBe(made.fingerprint);
  });

  it('tạo gần năm 2050 vẫn ghi đúng hạn', () => {
    expect(new Date(new X509Certificate(createStationCert(Date.UTC(2045, 0, 1)).certPem).validTo).getUTCFullYear()).toBe(2054);
  });
});

describe('xếp byte DER', () => {
  it('số có bit cao nhất bật được thêm byte 0, số 0 thừa ở đầu bị bỏ', () => {
    expect(hex(unsigned(Buffer.from([0x80, 1])))).toBe('0203008001');
    expect(hex(unsigned(Buffer.from([0, 0, 0x7f])))).toBe('02017f');
    expect(hex(unsigned(Buffer.from([0, 0])))).toBe('020100');
  });

  it('độ dài từ 128 byte trở lên dùng dạng dài', () => {
    expect(hex(utf8('a'.repeat(127)).subarray(0, 2))).toBe('0c7f');
    expect(hex(utf8('a'.repeat(128)).subarray(0, 3))).toBe('0c8180');
    expect(hex(utf8('a'.repeat(300)).subarray(0, 4))).toBe('0c82012c');
  });

  it('OID và mốc thời gian quanh năm 2050', () => {
    expect(hex(oid('1.2.840.10045.4.3.2'))).toBe('06082a8648ce3d040302');
    expect(time(Date.UTC(2049, 11, 31, 23, 59, 59)).toString('latin1')).toBe('\x17\x0d491231235959Z');
    expect(time(Date.UTC(2050, 0, 1)).toString('latin1')).toBe('\x18\x0f20500101000000Z');
  });
});
