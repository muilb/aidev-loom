// Ghim chứng chỉ của trạm (F17 R2, R2b; plan F17 §4). App chỉ tin đúng chứng chỉ người dùng đã xác nhận: không dùng
// danh sách tin cậy của hệ điều hành, không so tên máy hay IP.
import { X509Certificate, createHash } from 'node:crypto';
import https from 'node:https';
import tls from 'node:tls';

export interface PinnedCert {
  pem: string;
  /** SHA-256 của chứng chỉ, hex viết thường. */
  fingerprint: string;
}

/** Không nhận được byte nào trong chừng này → coi như mất nối. */
export const IDLE_MS = 15_000;

const sha256 = (der: Buffer): string => createHash('sha256').update(der).digest('hex');

/** Máy và cổng của địa chỉ trạm; IPv6 bỏ ngoặc vuông. */
export function stationHost(address: string): { host: string; port: number } {
  const u = new URL(address);
  return { host: u.hostname.replace(/^\[|\]$/g, ''), port: Number(u.port || 443) };
}

/**
 * Đọc chứng chỉ trạm đang dùng để người dùng so dấu (AC-17-20). Chỉ bắt tay TLS rồi đóng, không gửi yêu cầu nào. Đây là chỗ duy
 * nhất nối mà chưa kiểm chứng chỉ.
 */
export function readStationCert(address: string): Promise<PinnedCert> {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ ...stationHost(address), rejectUnauthorized: false, timeout: IDLE_MS }, () => {
      const der = socket.getPeerCertificate().raw;
      socket.destroy();
      resolve({ pem: new X509Certificate(der).toString(), fingerprint: sha256(der) });
    });
    socket.on('timeout', () => socket.destroy(new Error('timeout')));
    socket.on('error', reject);
  });
}

/** Mọi yêu cầu đi qua agent này; chứng chỉ khác thì Node đóng kết nối trước khi gửi byte nào của yêu cầu (AC-17-21). */
export function pinnedAgent(cert: PinnedCert): https.Agent {
  return new https.Agent({
    keepAlive: true,
    ca: cert.pem,
    // Ghi rõ: vắng thì biến môi trường `NODE_TLS_REJECT_UNAUTHORIZED=0` tắt được bước kiểm.
    rejectUnauthorized: true,
    // Phiên TLS nối lại bỏ qua `checkServerIdentity`, nên không giữ phiên nào.
    maxCachedSessions: 0,
    checkServerIdentity: (_host, peer) => (sha256(peer.raw) === cert.fingerprint ? undefined : new Error('station_cert')),
  });
}
