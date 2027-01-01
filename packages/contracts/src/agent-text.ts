// Hàm thuần quanh agent provider: phân loại lỗi theo văn bản, env allowlist (02 §5).
import type { AgentErrorCode, AgentEventOf, Usage4 } from './agent.ts';

// ---------------------------------------------------------------------------------------------------------------
// Phân loại lỗi từ văn bản (PoC: tiền tố quota:/auth:/model:) → AgentErrorCode. Provider dùng khi SDK không có mã.

const HTTP = String.raw`\b(?:status|http|error|code)[ :=]{1,3}`;
const AUTH = new RegExp(
  String.raw`\bnot logged in\b|\blog ?in required\b|\bplease (?:run )?\/?login\b|\bunauthori[sz]ed\b|\bauthentication(?:_failed| failed| error)\b|\binvalid (?:x-)?api[ -]?key\b|${HTTP}401\b|\bnot authenticated\b|\btoken (?:has )?expired\b`,
  'i',
);
const RULES: readonly { code: AgentErrorCode; re: RegExp; unless?: RegExp }[] = [
  {
    code: 'quota',
    re: /\busage limit|\bhit your (?:usage )?limit|\binsufficient_quota\b|\bcredit balance\b|\bout of credits\b|\bbilling[ _]error\b/i,
  },
  // Chỉ có chữ "quota" thì chưa chắc là hết hạn mức: lỗi đăng nhập cũng nhắc tới nó (T-07-25).
  { code: 'quota', re: /\bquota\b/i, unless: AUTH },
  { code: 'rate_limited', re: new RegExp(String.raw`\brate[ _-]?limit|\btoo many requests\b|${HTTP}429\b|\b429 too many\b`, 'i') },
  {
    code: 'auth',
    re: AUTH,
  },
  {
    code: 'model_unavailable',
    re: /\bdoes not have access to (?:the )?model\b|\bmodel_not_found\b|\bmodel\b[^.\n]{0,80}\b(?:does not exist|not found|is not supported)\b|\bnot supported\b[^.\n]{0,60}\bmodel\b|\binvalid model\b/i,
  },
  {
    code: 'transient',
    re: new RegExp(
      String.raw`\boverloaded\b|\bserver[ _]error\b|${HTTP}5\d\d\b|\b(?:ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENOTFOUND)\b|\bstream disconnected\b|\bconnection (?:reset|closed|error)\b|\breconnecting\b`,
      'i',
    ),
  },
];

/** Phân loại một message lỗi tự do. Không khớp gì → `internal` (bước fail, không thử lại). */
export function classifyErrorText(message: string): AgentErrorCode {
  for (const r of RULES) if (r.re.test(message) && !r.unless?.test(message)) return r.code;
  return 'internal';
}

// ---------------------------------------------------------------------------------------------------------------
// Env allowlist của process agent (02 §5).

/**
 * Biến luôn được giữ (02 §5): cơ bản + biến hệ thống Windows không chứa secret (S6: thiếu `LOCALAPPDATA` thì npm lặng
 * lẽ đổi chỗ cache). So khớp không phân biệt hoa thường (Windows: `Path`).
 */
export const AGENT_ENV_BASE: readonly string[] = [
  'PATH',
  'HOME',
  'USERPROFILE',
  'LANG',
  'TEMP',
  'TMP',
  'SystemRoot',
  'SystemDrive',
  'windir',
  'ComSpec',
  'PATHEXT',
  'APPDATA',
  'LOCALAPPDATA',
  'ProgramData',
  'ProgramFiles',
  'ProgramFiles(x86)',
  'ProgramW6432',
  'CommonProgramFiles',
  'CommonProgramFiles(x86)',
  'CommonProgramW6432',
  'HOMEDRIVE',
  'HOMEPATH',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE',
  'OS',
];

/** Engine luôn ép các biến này cho process agent / check (02 §5, ADR-006). */
export const AGENT_ENV_FORCED: Readonly<Record<string, string>> = {
  NoDefaultCurrentDirectoryInExePath: '1',
  GIT_TERMINAL_PROMPT: '0',
  GIT_CONFIG_COUNT: '2',
  GIT_CONFIG_KEY_0: 'gc.auto',
  GIT_CONFIG_VALUE_0: '0',
  GIT_CONFIG_KEY_1: 'maintenance.auto',
  GIT_CONFIG_VALUE_1: 'false',
};

/** Chỉ giữ biến trong allowlist (base + biến xác thực của chính provider + biến project khai báo), rồi ép AGENT_ENV_FORCED. */
export function pickAgentEnv(
  source: Readonly<Record<string, string | undefined>>,
  allow: readonly string[],
): Record<string, string> {
  const keep = new Set([...AGENT_ENV_BASE, ...allow].map((k) => k.toUpperCase()));
  const out: Record<string, string> = {};
  const forced = new Set(Object.keys(AGENT_ENV_FORCED).map((k) => k.toUpperCase()));
  for (const [k, v] of Object.entries(source)) {
    if (v !== undefined && keep.has(k.toUpperCase()) && !forced.has(k.toUpperCase())) out[k] = v;
  }
  return { ...out, ...AGENT_ENV_FORCED };
}

/** Lượt đứt mà không có kết quả: lỗi `internal` của lượt đã bắt đầu là tiến trình AI chết, mã khác giữ nguyên. */
export function markDied(e: AgentEventOf<'error'>, started: boolean): AgentEventOf<'error'> {
  return started && e.code === 'internal' ? { ...e, died: true } : e;
}

/** "cache N %" của thẻ lượt và event cuối lượt (F06 R14): `cacheRead / input` (`input` đã gồm cache, 02 §5); lượt không có input → null. */
export function cachePercent(u: Pick<Usage4, 'input' | 'cacheRead'>): number | null {
  return u.input > 0 ? Math.round((u.cacheRead / u.input) * 100) : null;
}
