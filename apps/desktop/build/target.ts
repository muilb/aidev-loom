// Nền tảng của gói đang dựng hay đang kiểm: `--target <id>` (T-16-81). Không ghi thì là Windows, như trước khi có bản Linux.
import { type DesktopPlatform, platformById, WINDOWS } from '@aidev/engine-host/platform';

export function targetFromArgs(argv: readonly string[]): DesktopPlatform {
  const i = argv.indexOf('--target');
  return i < 0 ? WINDOWS : platformById(argv[i + 1] ?? '');
}
