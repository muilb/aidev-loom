// Chép binary CLI của SDK vào out/vendor để electron-builder đưa vào app.asar.unpacked (ADR-001).
// Phase 1 CHỈ `claude.exe` (quyết định bổ sung của Owner trong ADR-001); Codex vào gói từ Phase 2.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

/** Bố cục vendor bên trong app (tương đối gốc app); khi đóng gói nằm ở `<resources>/app.asar.unpacked/<đây>`. */
export const VENDOR_REL = path.join('out', 'vendor');
export const CLAUDE_EXE_REL = path.join(VENDOR_REL, 'claude', 'claude.exe');

/** Gói khai báo `@anthropic-ai/claude-agent-sdk` trong workspace (01 §3: package DUY NHẤT dùng SDK). */
export function providerClaudePackageJson(repoRoot: string): string {
  return path.join(repoRoot, 'packages', 'providers', 'provider-claude', 'package.json');
}

/** `claude.exe` trong gói nền tảng tuỳ chọn `…-win32-x64`, đi từ package khai báo SDK (ADR-001: dev resolve). */
export function devClaudeExe(fromPackageJson: string): string {
  const sdkEntry = createRequire(fromPackageJson).resolve('@anthropic-ai/claude-agent-sdk');
  return createRequire(sdkEntry).resolve('@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe');
}

/** Hard link nếu cùng ổ (nhanh, không tốn chỗ), không thì chép. */
export function place(src: string, dst: string): void {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.rmSync(dst, { force: true });
  try {
    fs.linkSync(src, dst);
  } catch {
    fs.copyFileSync(src, dst);
  }
}

export function vendorClaude(repoRoot: string, appRoot: string): { file: string; bytes: number } {
  const src = devClaudeExe(providerClaudePackageJson(repoRoot));
  const dst = path.join(appRoot, CLAUDE_EXE_REL);
  fs.rmSync(path.join(appRoot, VENDOR_REL), { recursive: true, force: true });
  place(src, dst);
  return { file: dst, bytes: fs.statSync(dst).size };
}
