// Mở engine (`@aidev/engine-host/utility-entry`, bundle thành out/engine.mjs) bằng Electron utilityProcess
// (01 §2, ADR-001), gửi `init` + MessagePort theo contracts/engine-wire.ts. Logic trạng thái / client: engine-link.ts.
import { type AuditKeyring, type EngineInit, redactSecrets } from '@aidev/contracts';
import { MessageChannelMain, utilityProcess } from 'electron';
import { engineEnv } from './engine-env.ts';
import { type EngineLink, linkEngine } from './engine-link.ts';
import type { Log } from './log.ts';

export interface StartEngineOptions {
  entry: string;
  aidevHome: string;
  isPackaged: boolean;
  resourcesPath: string;
  /** `null` = `safeStorage` không khả dụng / chưa có keyring → engine không ghi event (F13 R4b). */
  keyring: AuditKeyring | null;
  log: Log;
}

export function startEngine(opts: StartEngineOptions): EngineLink {
  const forkedAt = Date.now();
  const child = utilityProcess.fork(opts.entry, [], {
    serviceName: 'aidev-engine',
    stdio: 'pipe',
    env: engineEnv(process.env),
  });
  const { port1, port2 } = new MessageChannelMain();
  const link = linkEngine(child, port1, opts.log);
  const text = (b: Buffer): string => redactSecrets(b.toString('utf8').trimEnd()).slice(0, 4000);
  child.stdout?.on('data', (b: Buffer) => opts.log('engine:stdout', { text: text(b) }));
  child.stderr?.on('data', (b: Buffer) => opts.log('engine:stderr', { text: text(b) }));
  child.on('spawn', () => opts.log('engine:spawn', { pid: child.pid, ms: Date.now() - forkedAt }));
  const init: EngineInit = {
    type: 'init',
    aidevHome: opts.aidevHome,
    isPackaged: opts.isPackaged,
    resourcesPath: opts.resourcesPath,
    forkedAt,
    keyring: opts.keyring,
  };
  child.postMessage(init, [port2]);
  return link;
}
