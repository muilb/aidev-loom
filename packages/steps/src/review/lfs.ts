// File ở Git LFS (kho file lớn của git, T-07-24): git chỉ lưu một file trỏ vài dòng, nội dung thật nằm ngoài repo. Reviewer nhận câu báo thay cho
// chữ của file trỏ, để không nhận xét nhầm mấy dòng đó.

/** Không xét giá trị `oid`: bộ che khoá có thể đã thay nó. */
const POINTER = /^version https:\/\/git-lfs\.github\.com\/spec\/v1\n(?:ext-\d-[^\n]+\n)*oid [^\n]+\nsize (\d{1,15})\n?$/;

/** Cỡ thật (byte) ghi trong file trỏ; `null` = không phải file trỏ. Chỉ nhận khi cả nội dung đúng khuôn, nên không giấu được chữ nào khác. */
export function lfsPointerSize(text: string): number | null {
  const size = text.length <= 1024 ? POINTER.exec(text)?.[1] : undefined;
  return size === undefined ? null : Number(size);
}


/** Chữ của một phía: dòng chung và dòng của phía đó. Dòng `\ No newline…` không phải nội dung. */
const side = (body: readonly string[], mark: '+' | '-'): string =>
  body.filter((l) => l.startsWith(' ') || l.startsWith(mark)).map((l) => `${l.slice(1)}\n`).join('');

/** Thay phần nội dung của file ở LFS trong patch bằng một câu báo. File chuyển vào hay ra khỏi LFS thì phía không ở LFS vẫn giữ nguyên. */
export function hideLfsPointers(patch: string): string {
  // Dòng nội dung luôn có tiền tố nên không bắt đầu bằng `diff --git`.
  return patch.split(/(?<![^\n])(?=diff --git )/).map((block) => {
    const at = block.search(/^@@ /m);
    if (at < 0) return block;
    const [head = '', ...body] = block.slice(at).replace(/\n$/, '').split('\n');
    // File trỏ chỉ có vài dòng nên patch của nó luôn gọn trong một hunk.
    if (body.some((l) => l.startsWith('@@ '))) return block;
    const [before, after] = [lfsPointerSize(side(body, '-')), lfsPointerSize(side(body, '+'))];
    if (before === null && after === null) return block;
    // Chỉ một phía là file trỏ thì dòng chung cũng là nội dung của phía kia.
    const one = before === null || after === null;
    const kept = body.filter((l) => (l.startsWith('-') && before === null) || (l.startsWith('+') && after === null) || (one && l.startsWith(' ')));
    const sizes = [before === null ? [] : `before: ${before} bytes`, after === null ? [] : `after: ${after} bytes`].flat().join(', ');
    const note = `[file stored in Git LFS, content not available; ${sizes}]`;
    return `${block.slice(0, at)}${kept.some((l) => !l.startsWith(' ')) ? `${[head, ...kept].join('\n')}\n` : ''}${note}\n`;
  }).join('');
}
