// Đọc manifest JSON (`package.json`, `composer.json`).
export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Không phải object JSON → null. */
export function manifestOf(text: string | undefined): Record<string, unknown> | null {
  try {
    const data: unknown = JSON.parse((text ?? '').replace(/^\uFEFF/, ''));
    return isRecord(data) ? data : null;
  } catch {
    return null;
  }
}
