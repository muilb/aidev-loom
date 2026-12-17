/**
 * Port `ShellInspector` (F06 plan §2, T-06-25): kiểm lệnh Bash (Git Bash) / PowerShell ở bước shell của chuỗi guard
 * (02 §7.3, AC-06-17). Cài đặt ở `adapters/isolation` (lexer mang từ PoC), `engine-host` nối vào `KernelRuntime`.
 * Lõi chỉ quyết định deny; chưa nối → Bash / PowerShell luôn bị chặn (fail-closed, như Phase 1).
 */
export type ShellDialect = 'bash' | 'powershell';

export type ShellInspection =
  | {
      /** Đường dẫn đọc (đối số, redirect `<`, đích `cd`); tương đối = theo cwd của lần gọi tool. */
      paths: string[];
      /** Đích redirect `>` / `>>` (ghi). Vắng = không có. */
      writes?: string[];
      /**
       * Đường dẫn lệnh đọc đệ quy (`grep -r`, `tar c`, `rg`, `Get-ChildItem -Recurse`): kiểm như Grep — thư mục chứa mục
       * nhạy cảm thì deny ở mọi readScope. Vắng = không có.
       */
      searches?: string[];
      /** Code inline (`node -e`, `python -c`, `powershell -Command`…) đọc file / gọi process. */
      inlineRead: boolean;
      /** Code inline nhắc tới mục nhạy cảm built-in. Vắng = không. */
      inlineSensitive?: boolean;
    }
  | { unparsable: true; reason?: string };

export interface ShellInspector {
  paths(cmd: string, shell: ShellDialect): ShellInspection;
}
