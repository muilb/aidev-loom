// Tên file của finding, một luật cho mọi nơi so (02 §10.3): fingerprint, cặp trùng, và patch của file ở bước `review`.
/** Dấu `/`, bỏ `./` đầu. Không có file → chuỗi rỗng. */
export function normalizeFile(file: string | null): string {
  return (file ?? '').replace(/\\/g, '/').replace(/^(\.\/)+/, '');
}
