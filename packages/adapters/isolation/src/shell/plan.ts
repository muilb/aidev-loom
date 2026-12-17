/** Cách phân loại đối số của một lệnh (dùng chung `commands.ts` và `writes.ts`). */
export interface ArgPlan {
  write: Set<number>;
  /** Không phải đường dẫn: mẫu, script, nội dung, giá trị cờ. */
  skip: Set<number>;
  /** Giá trị cờ là file được đọc (`grep -f FILE`, `awk -f PROG`). */
  read: Set<number>;
  /** Lệnh tìm kiếm có đối số vị trí là đường dẫn (không có → tìm ở thư mục hiện tại). */
  hasPath: boolean;
  opaque?: string;
  /** Giải nén vào thư mục hiện tại (không có `-C` / `-o`): cwd là nơi ghi. */
  extractTo?: true;
  /** Đối số mà đường dẫn chỉ là một phần của từ (`-o../x`, `--output=x`, `-OutFile:x`): chỉ số → phần đường dẫn. */
  rewrite?: Map<number, string>;
  /** Đích ghi không nằm trong đối số (`git config --global` → `~/.gitconfig`, `npm -g` → `~`, `wget` → cwd). */
  extraWrites?: string[];
}
