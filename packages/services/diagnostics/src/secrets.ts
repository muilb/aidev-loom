// Danh sách giá trị bí mật đã biết cho gói chẩn đoán (01 §11, F12 R12, AC-12-39): giá trị biến env chứa khoá,
// nội dung `.env*` của các project đã đăng ký, khoá audit `AIDEV_AUDIT_KEY_HEX` (ADR-007). Che ở dạng nguyên văn, hex, base64.
// Không bao giờ log các giá trị này.
import fs from 'node:fs';
import path from 'node:path';
import { REDACTED, redactArgText, redactSecrets } from '@aidev/contracts';

/** Tên biến env mang bí mật (ngoài danh sách `envKeys` của provider). */
const SECRET_ENV_NAME_RE = /(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH|COOKIE)/i;
const ENV_FILE_RE = /^\.env(?:\..+)?$/i;
/** Giá trị ngắn hơn dễ che nhầm chữ thường. */
const MIN_SECRET_LENGTH = 8;
const MAX_ENV_FILE_BYTES = 256 * 1024;

export const AUDIT_KEY_ENV = 'AIDEV_AUDIT_KEY_HEX';

export interface SecretSources {
  env: Readonly<Record<string, string | undefined>>;
  /** Tên biến env chứa khoá theo provider (`envKeys`). */
  secretEnvKeys?: readonly string[];
  /** Thư mục gốc các project đã đăng ký — đọc `.env*` ở gốc. */
  projectRoots?: readonly string[];
}

/** Giá trị của các dòng `KEY=VALUE` (bỏ `export`, nháy bao ngoài, comment). */
export function envFileValues(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_.-]*\s*=\s*(.*)$/.exec(raw);
    if (!m?.[1]) continue;
    let v = m[1].trim();
    const q = /^(['"])(.*)\1$/.exec(v);
    v = q?.[2] ?? v.replace(/\s+#.*$/, '');
    out.push(v);
  }
  return out;
}

function projectEnvValues(root: string): string[] {
  let names: string[];
  try {
    names = fs.readdirSync(root).filter((n) => ENV_FILE_RE.test(n));
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const n of names) {
    try {
      const p = path.join(root, n);
      if (!fs.statSync(p).isFile() || fs.statSync(p).size > MAX_ENV_FILE_BYTES) continue;
      out.push(...envFileValues(fs.readFileSync(p, 'utf8')));
    } catch {
      // không đọc được → bỏ qua
    }
  }
  return out;
}

/** Mọi giá trị bí mật đã biết (đã bỏ trùng, đủ dài). */
export function collectSecrets(s: SecretSources): string[] {
  const keys = new Set(s.secretEnvKeys ?? []);
  keys.add(AUDIT_KEY_ENV);
  for (const k of Object.keys(s.env)) if (SECRET_ENV_NAME_RE.test(k)) keys.add(k);
  const values = [...keys].map((k) => s.env[k]).filter((v): v is string => typeof v === 'string');
  for (const root of s.projectRoots ?? []) values.push(...projectEnvValues(root));
  return [...new Set(values.map((v) => v.trim()).filter((v) => v.length >= MIN_SECRET_LENGTH))];
}

/**
 * Các dạng mã hoá cần che của một giá trị: nguyên văn, escape JSON (một / hai lớp), hex (thường / hoa), base64 (chuẩn / url,
 * có / không padding).
 */
export function secretForms(value: string): string[] {
  const bufs = [Buffer.from(value, 'utf8')];
  // Khoá dạng hex (ví dụ khoá audit) → che cả base64 của byte thô.
  if (/^(?:[0-9a-f]{2}){8,}$/i.test(value)) bufs.push(Buffer.from(value, 'hex'));
  const forms = new Set<string>([value]);
  // Log kỹ thuật là JSON lines (log main bọc stdout / stderr của engine, có khi chính là một dòng JSON) → giá trị có `"`,
  // `\` hay ký tự điều khiển nằm trong file ở dạng đã escape JSON một hoặc hai lớp.
  const once = JSON.stringify(value).slice(1, -1);
  forms.add(once).add(JSON.stringify(once).slice(1, -1));
  for (const b of bufs) {
    const hex = b.toString('hex');
    const b64 = b.toString('base64');
    for (const f of [hex, hex.toUpperCase(), b64, b64.replace(/=+$/, ''), b.toString('base64url')]) forms.add(f);
  }
  // Dài trước để không che dở dạng dài hơn chứa dạng ngắn.
  return [...forms].filter((f) => f.length >= MIN_SECRET_LENGTH).sort((a, b) => b.length - a.length);
}

/** Bộ che: mẫu chung (02 §5), đối số dòng lệnh mang bí mật, và mọi dạng của các giá trị bí mật đã biết. */
export function makeScrubber(secrets: readonly string[]): (text: string) => string {
  const forms = [...new Set(secrets.flatMap(secretForms))].sort((a, b) => b.length - a.length);
  return (text) => {
    let out = text;
    for (const f of forms) if (out.includes(f)) out = out.split(f).join(REDACTED);
    return redactArgText(redactSecrets(out));
  };
}
