// Engine headless (01 §1 điểm 3, ADR-007 Quyết định 8): cho aidev-cli, test và CI — không có safeStorage.
// Khoá audit lấy từ `AIDEV_AUDIT_KEY_HEX` với `AIDEV_HOME` riêng; thiếu biến → không ghi event (như `unavailable`).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { AuditKeyHexSchema, type AuditKeyring } from '@aidev/contracts';
import { type Engine, type EngineOptions, startEngine } from './engine.ts';
import { createProviders } from './providers.ts';
import { defaultEngineGit } from './runtime.ts';
import { stdioTransport } from './transports.ts';

export const AUDIT_KEY_ENV = 'AIDEV_AUDIT_KEY_HEX';
/** Keyring của app desktop (ADR-007): có tệp này → `AIDEV_HOME` là thư mục của app, CLI từ chối chạy. */
export const DESKTOP_KEYRING_FILE = 'audit-keys.json';

export class HeadlessError extends Error {
  readonly code: 'desktop_home' | 'audit_key_invalid' | 'aidev_home_missing';
  constructor(code: HeadlessError['code'], message: string) {
    super(message);
    this.name = 'HeadlessError';
    this.code = code;
  }
}

/**
 * Keyring cho headless. `id` = `env-` + 12 ký tự đầu sha256(khoá): đổi khoá giữa hai lần chạy cùng `AIDEV_HOME`
 * thì chuỗi coi khoá cũ là mất (ngừng ghi) thay vì ký nhầm. Thông điệp lỗi không bao giờ chứa giá trị biến.
 */
export function headlessKeyring(aidevHome: string, env: Readonly<Record<string, string | undefined>>): AuditKeyring | null {
  if (fs.existsSync(path.join(aidevHome, DESKTOP_KEYRING_FILE))) {
    throw new HeadlessError('desktop_home', `AIDEV_HOME có ${DESKTOP_KEYRING_FILE} (thư mục của app desktop): headless không chạy ở đây`);
  }
  const raw = env[AUDIT_KEY_ENV];
  if (raw === undefined || raw === '') return null;
  const hex = AuditKeyHexSchema.safeParse(raw.trim());
  if (!hex.success) throw new HeadlessError('audit_key_invalid', `${AUDIT_KEY_ENV} phải là 64 ký tự hex (32 byte)`);
  const id = `env-${createHash('sha256').update(Buffer.from(hex.data, 'hex')).digest('hex').slice(0, 12)}`;
  return { activeKeyId: id, keys: [{ id, keyHex: hex.data.toLowerCase() }] };
}

export interface HeadlessOptions {
  aidevHome: string;
  env: Readonly<Record<string, string | undefined>>;
  input: Readable;
  output: Writable;
  onError?: (err: unknown) => void;
  /** Bật provider giả (test / CI qua mã nguồn; bản bundle phát hành bỏ hẳn, xem `createProviders`). Mặc định tắt. */
  e2e?: boolean;
  engine?: Partial<Omit<EngineOptions, 'aidevHome' | 'keyring'>>;
}

export interface Headless {
  engine: Engine;
  /** Resolve sau khi stdin đóng và engine đã đóng (neo cuối đã ghi). */
  done: Promise<void>;
}

/** Engine nói NDJSON trên stdio; đóng khi stdin kết thúc. Provider + git của máy nối như bản Electron. */
export async function startHeadless(opts: HeadlessOptions): Promise<Headless> {
  const onError = opts.onError ?? (() => {});
  const keyring = headlessKeyring(opts.aidevHome, opts.env);
  const providers = opts.engine?.providers ?? (await createProviders({ e2e: opts.e2e ?? false, resourcesPath: '', isPackaged: false, aidevHome: opts.aidevHome }));
  const git = opts.engine?.git !== undefined ? opts.engine.git : defaultEngineGit(opts.aidevHome, onError);
  const engine = startEngine({ ...opts.engine, providers, git, aidevHome: opts.aidevHome, keyring, onError });
  const transport = stdioTransport(opts.input, opts.output, onError);
  engine.connect(transport);
  const done = transport.ended.then(() => engine.drain()).then(() => engine.close());
  return { engine, done };
}
