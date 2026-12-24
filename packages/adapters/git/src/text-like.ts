// File văn bản mà git coi là nhị phân (vì có byte NUL) để `filePatch` vẫn hiện nội dung cho người duyệt (F08 R10; T-08-16).
// Heuristic: thà hiện một file nhị phân thành chữ lạ còn hơn giấu nội dung của một file mã nguồn.

/** Đuôi file mã nguồn, cấu hình và văn bản phổ biến. */
const TEXT_EXT = new Set(
  (
    'js jsx ts tsx mjs cjs mts cts vue svelte json jsonc json5 yml yaml toml ini cfg conf properties env xml html htm css scss sass less ' +
    'md mdx txt rst csv tsv py pyi rb go rs java kt kts scala groovy gradle c h cc cpp cxx hpp hh cs fs vb swift m mm dart php pl pm lua r ' +
    'sh bash zsh fish ps1 psm1 bat cmd sql graphql proto tf hcl nix ex exs erl hs ml clj lock'
  ).split(' '),
);
/** Tên file văn bản không có đuôi. */
const TEXT_NAMES = new Set(['makefile', 'dockerfile', 'gemfile', 'rakefile', 'jenkinsfile', 'procfile', 'vagrantfile', 'license', 'readme']);

const utf8 = new TextDecoder('utf-8', { fatal: true });

/** Tên `path` là của file văn bản: đuôi phổ biến, tên quen thuộc, hay file ẩn không đuôi (`.npmrc`, `.gitignore`…). */
function textName(path: string): boolean {
  const base = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  const dot = base.lastIndexOf('.');
  return TEXT_NAMES.has(base) || dot === 0 || (dot > 0 && TEXT_EXT.has(base.slice(dot + 1)));
}

/** Byte điều khiển (trừ tab, xuống dòng, `\v`, `\f`, `\r` và ESC) chiếm không quá 1/10 nội dung. */
function fewControls(body: string): boolean {
  let n = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body.charCodeAt(i);
    if ((c < 0x20 && (c < 0x09 || c > 0x0d) && c !== 0x1b) || c === 0x7f) n++;
  }
  return n * 10 <= body.length;
}

/**
 * File `path` có nội dung `body` (latin1, mỗi ký tự một byte) nên hiện như văn bản: tên của file văn bản, bắt đầu bằng `#!`, hay
 * nội dung chủ yếu là văn bản: UTF-8 hợp lệ (ảnh, file nén gần như không bao giờ hợp lệ) và ít byte điều khiển.
 */
export function looksTextual(path: string, body: string): boolean {
  if (textName(path) || body.startsWith('#!')) return true;
  if (!fewControls(body)) return false;
  try {
    utf8.decode(Buffer.from(body, 'latin1'));
    return true;
  } catch {
    return false;
  }
}
