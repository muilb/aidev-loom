// Chứng chỉ HTTPS do trạm tự tạo (F17 R2, plan F17 §4 cách 1). Khoá và chữ ký do `node:crypto` làm; file này chỉ xếp chứng chỉ
// X.509 theo khuôn cố định. App tin đúng chứng chỉ này bằng dấu nhận dạng, không nhìn tên hay địa chỉ ghi trong đó.
import { X509Certificate, createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { bits, context, octets, oid, sequence, set, time, unsigned, utf8 } from './der.ts';

const DAY = 24 * 60 * 60 * 1000;
/** Lùi một ngày để máy lệch giờ vẫn nối được. */
const VALID_BEFORE = DAY;
const VALID_FOR = 3650 * DAY;

const ECDSA_SHA256 = sequence(oid('1.2.840.10045.4.3.2'));
const NAME = sequence(set(sequence(oid('2.5.4.3'), utf8('aidev station'))));
const SERVER_AUTH = sequence(oid('2.5.29.37'), octets(sequence(oid('1.3.6.1.5.5.7.3.1'))));

export interface StationCert {
  certPem: string;
  /** Khoá riêng: không rời thư mục dữ liệu của trạm, không vào bản sao lưu (R32b). */
  keyPem: string;
  fingerprint: string;
}

/** Dấu nhận dạng: SHA-256 của chứng chỉ, hex viết thường (`CertFingerprintSchema`). */
export function certFingerprint(certPem: string): string {
  return createHash('sha256').update(new X509Certificate(certPem).raw).digest('hex');
}

export function createStationCert(now: number): StationCert {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const body = sequence(
    context(0, unsigned(Buffer.from([2]))), // Phiên bản 3.
    unsigned(randomBytes(16)),
    ECDSA_SHA256,
    NAME,
    sequence(time(now - VALID_BEFORE), time(now + VALID_FOR)),
    NAME,
    publicKey.export({ type: 'spki', format: 'der' }),
    context(3, sequence(SERVER_AUTH)),
  );
  const der = sequence(body, ECDSA_SHA256, bits(sign('sha256', body, privateKey)));
  const certPem = new X509Certificate(der).toString();
  return { certPem, keyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, fingerprint: certFingerprint(certPem) };
}
