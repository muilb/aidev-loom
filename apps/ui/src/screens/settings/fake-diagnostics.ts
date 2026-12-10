// `diagnostics.export` giả (F12 R12) cho dev / test UI. Engine thật: luồng B (T-12-10) — zip đã che secret, không mã nguồn.
// Quy ước: `targetDir` chứa `readonly` → thư mục không ghi được (`invalid_input`, AC-12-39).
import { ApiFailure, apiError } from '@aidev/contracts';
import type { ApiName, ApiOutput, ApiParsedInput } from '@aidev/contracts';

type FakeHandlers = { [N in ApiName]: (input: ApiParsedInput<N>) => ApiOutput<N> };

export interface FakeDiagnosticsStore {
  /** Các lần xuất đã gọi (để test kiểm `includeTranscripts`). */
  exports: Array<ApiParsedInput<'diagnostics.export'>>;
  handlers: Pick<FakeHandlers, 'diagnostics.export'>;
}

export function createFakeDiagnostics(now: () => number = Date.now): FakeDiagnosticsStore {
  const exports: FakeDiagnosticsStore['exports'] = [];
  return {
    exports,
    handlers: {
      'diagnostics.export': (input) => {
        if (/readonly/i.test(input.targetDir)) throw new ApiFailure(apiError('invalid_input', 'fake: target not writable', { reason: 'not_writable' }));
        exports.push(input);
        const stamp = new Date(now()).toISOString().replace(/[:.]/g, '-');
        const sep = input.targetDir.includes('/') && !input.targetDir.includes('\\') ? '/' : '\\';
        return { path: `${input.targetDir.replace(/[\\/]+$/, '')}${sep}aidev-diagnostics-${stamp}.zip`, bytes: input.includeTranscripts ? 2_621_440 : 184_320 };
      },
    },
  };
}
