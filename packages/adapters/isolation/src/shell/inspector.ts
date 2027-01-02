/**
 * Cài đặt port `ShellInspector` của lõi (`kernel/guard`, F06 plan §2, T-06-25). Kiểu khai báo lại ở đây (khớp theo cấu
 * trúc) để adapter không phải phụ thuộc `@aidev/kernel`. Lõi quyết định deny; adapter chỉ báo đường dẫn đọc / ghi,
 * code inline và chỗ không phân tích được. Best-effort (02 §7.3): script tự viết rồi chạy vẫn lách được.
 * Dialect `bash` là Git Bash trên Windows (`/c/…`, `/cygdrive/c/…`); WSL (`/mnt/c/…`) không hỗ trợ (`wsl` → không phân
 * tích được). Không chắc → không phân tích được (lõi deny), chấp nhận từ chối thừa (vd `--base=/app/`).
 * Là lớp phòng thêm, không phải hộp cát: bảng lệnh ghi / đổi máy (`writes.ts`) không bao giờ đủ; chương trình tự ghi
 * file theo cấu hình riêng (build script, hook của npm, `make`), script tự viết rồi chạy, và ghi `.git/config` /
 * `.git/hooks` của repo (lane C lo) vẫn lọt. Script của `sed` / `awk` có lệnh chạy / đọc / ghi file → không phân tích
 * được (`scripts.ts`); trình thông dịch khác chạy file script thì không kiểm nội dung. Link: đích của link coi là đích
 * ghi (`ln -s`, `mklink`, `New-Item -ItemType Junction`); Git Bash mặc định chép thay vì tạo symlink (cần kiểm máy
 * thật). Lớp chặn thật là cách ly mức B/C.
 *
 * Giới hạn đã biết (Owner chọn 17/12, review #211 lần 5): các lệnh sau ghi ra ngoài worktree mà bộ dò không thấy. Chúng
 * chỉ lọt khi `readScope: unrestricted` (ở `worktree` không đọc được gì ngoài worktree), không sửa trong lớp này; hook
 * và sandbox mới là lớp chặn chính.
 *  - `patch -B <ngoài>/` (tiền tố bản sao lưu).
 *  - Đối số ra ở vị trí: `uniq a <ngoài>`, `csplit -f <ngoài>/p a 1`, `sqlite3 <ngoài>/db …` (tạo file).
 *  - Windows: `certutil -urlcache -split -f URL <ngoài>`, `certutil -decode a <ngoài>`, `bitsadmin /transfer j URL <ngoài>`.
 *  - Script sed lấy từ biến môi trường có sẵn: `sed "$SCRIPT" a` (gán trong cùng dòng thì đã chặn).
 * Chặn nhầm đã biết: đích tương đối của `ln -s ../x src/x` tính từ cwd thay vì thư mục chứa link; `xargs … < list`;
 * `npm run build -- --base=/app/` ở `readScope: worktree`.
 * `git apply --unsafe-paths` (cả dạng viết tắt) không phân tích được ở mọi `readScope`: đích ghi nằm trong file patch,
 * mà file patch có thể nằm ngay trong worktree (review #211, #239). Cờ được so sau khi mở biến / brace; đối số không
 * tĩnh của `git apply`, alias / include đặt qua `-c`, `--config-env`, `GIT_CONFIG_*` hay `git config` cũng không phân tích
 * được (`git.ts`). Lệnh con git phải là lệnh có thật của git, và không được xoá / ghi đè nhánh, tag, stash dùng chung với repo chính
 * (`shared-refs.ts`, T-06-54). Chuỗi / ngoặc không đóng → không phân tích được (`quotes.ts`).
 */
import { inlineMentionsSensitive, inlineReadsFiles } from './scripts.ts';
import { extractShellTargets, isAbsolute, type ShellTarget } from './targets.ts';

export type ShellDialect = 'bash' | 'powershell';

export type ShellInspection =
  | {
      /** Đường dẫn đọc (đối số, redirect `<`, đích `cd`); tương đối = theo cwd của lần gọi tool. */
      paths: string[];
      /** Đích ghi: redirect `>` / `>>`, đối số của lệnh ghi (`rm`, `cp` đích, `Set-Content`, `tar -C`…), cwd khi giải nén. */
      writes: string[];
      /** Đường dẫn của lệnh đọc đệ quy (`grep -r`, `tar`, `rg`, `-Recurse`): lõi kiểm như Grep. */
      searches: string[];
      /** Có code inline (`node -e`, `python -c`…) đọc file / gọi process. */
      inlineRead: boolean;
      /** Code inline nhắc tới mục nhạy cảm built-in (`.ssh`, `.env`…). */
      inlineSensitive: boolean;
    }
  | { unparsable: true; reason: string };

export interface ShellInspector {
  paths(cmd: string, shell: ShellDialect): ShellInspection;
}

export interface ShellInspectorOptions {
  /** Biến môi trường được mở trong đường dẫn (`$HOME`, `$env:USERPROFILE`, `%APPDATA%`); khoá chữ hoa. */
  vars?: Readonly<Record<string, string>>;
  /** Hệ điều hành chạy lệnh; vắng = Windows. */
  platform?: NodeJS.Platform;
}

/** Đường dẫn của mục tiêu ghép với cwd sau `cd` (dấu `/`, lõi chuẩn hoá). */
function resolved(t: ShellTarget): string {
  return t.cwd === '' || isAbsolute(t.raw) ? t.raw : `${t.cwd}/${t.raw}`;
}

export function createShellInspector(o: ShellInspectorOptions = {}): ShellInspector {
  const vars = Object.fromEntries(Object.entries(o.vars ?? {}).map(([k, v]) => [k.toUpperCase(), v]));
  return {
    paths(cmd, shell) {
      const st = extractShellTargets(cmd, shell, vars, o.platform === 'linux');
      const first = st.opaque[0];
      if (first !== undefined) return { unparsable: true, reason: first };
      return {
        paths: st.paths.filter((t) => !t.write && !t.search).map(resolved),
        writes: st.paths.filter((t) => t.write).map(resolved),
        searches: st.paths.filter((t) => t.search).map(resolved),
        inlineRead: st.inline.some((i) => inlineReadsFiles(i.code)),
        inlineSensitive: st.inline.some((i) => inlineMentionsSensitive(i.code)),
      };
    },
  };
}
