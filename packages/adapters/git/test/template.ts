// Repo mẫu cho test git: dựng một lần bằng git rồi mỗi ca nhận một bản chép riêng ở thư mục riêng. Trên Windows mỗi process git tốn
// 30–60 ms và `git submodule` là script chạy hàng chục process, nên dựng lại repo ở từng ca là phần lớn thời gian của các test này.
// Các ca không dùng chung gì với nhau: bản mẫu chỉ được đọc.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAX_TEXT = 64 * 1024;

/** File git ghi đường dẫn tuyệt đối vào (`.git` của worktree / submodule, `config`, `gitdir`, log). Object và pack thì không. */
function rewritten(src: string, inGit: boolean, from: string, to: string): Buffer | null {
  if (fs.statSync(src).size > MAX_TEXT) return null;
  const data = fs.readFileSync(src);
  if (!data.includes(from)) return null;
  // Trong cây làm việc, nội dung đã commit không đổi theo được: repo mẫu không được có chỗ như vậy.
  if (!inGit) throw new Error(`bản mẫu có đường dẫn của chính nó trong ${src}`);
  // latin1: mỗi byte một ký tự, file không phải văn bản vẫn giữ nguyên các byte khác. Tên có dấu cũng phải đổi sang dạng byte đó.
  const bytes = (t: string): string => Buffer.from(t).toString('latin1');
  const out = Buffer.from(data.toString('latin1').replaceAll(bytes(from), bytes(to)), 'latin1');
  if (out.includes(from)) throw new Error(`không đổi hết đường dẫn trong ${src}`);
  return out;
}

function copy(src: string, dst: string, inGit: boolean, names?: { from: string; to: string }): void {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const [a, b] = [path.join(src, e.name), path.join(dst, e.name)];
    const git = inGit || e.name === '.git' || src.endsWith('.git');
    if (e.isDirectory()) copy(a, b, git, names);
    else if (!e.isFile()) throw new Error(`bản mẫu có link: ${a}`);
    else if (git && e.name.endsWith('.sample')) continue;
    else {
      const text = names === undefined || src.includes(`${path.sep}objects`) ? null : rewritten(a, git, names.from, names.to);
      // Ghi thẳng nội dung mới, không chép rồi ghi đè: git trên Windows để file `.git` ở chế độ ẩn, ghi đè bị EPERM.
      if (text === null) fs.copyFileSync(a, b);
      else fs.writeFileSync(b, text);
    }
  }
}

/**
 * Bản chép của thư mục `template` ở một thư mục mới nằm cạnh nó, cùng tiền tố tên. Đường dẫn tuyệt đối trong các file của git được đổi
 * sang chỗ mới bằng cách thay tên thư mục (ngẫu nhiên, cùng độ dài, nên đúng với mọi kiểu viết dấu `/`, `\`, `\\`).
 */
export function copyTemplate(template: string): string {
  const from = path.basename(template);
  const to = fs.mkdtempSync(path.join(path.dirname(template), from.slice(0, -6)));
  copy(template, to, false, { from, to: path.basename(to) });
  return to;
}

const fixtures = new Map<string, string>();
/**
 * Bản chép riêng của thư mục (tên bắt đầu bằng `prefix`) mà `build` dựng. `build` chạy một lần cho mỗi `key`: mọi thứ làm nội dung khác
 * đi phải có trong `key`.
 */
export function fixture(prefix: string, key: unknown, build: (root: string) => void): string {
  const id = JSON.stringify([prefix, key]);
  let template = fixtures.get(id);
  if (template === undefined) {
    template = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    build(template);
    fixtures.set(id, template);
  }
  return copyTemplate(template);
}

/** Chép một thư mục `.git` không có đường dẫn tuyệt đối bên trong. */
export const copyGitDir = (from: string, to: string): void => copy(from, to, true);

/** `build` chạy một lần cho mỗi khoá, lần đầu cần tới. */
export function once<T, A extends unknown[]>(build: (key: string, ...args: A) => Promise<T>): (key: string, ...args: A) => Promise<T> {
  const made = new Map<string, Promise<T>>();
  return (key, ...args) => {
    const hit = made.get(key) ?? build(key, ...args);
    made.set(key, hit);
    return hit;
  };
}
