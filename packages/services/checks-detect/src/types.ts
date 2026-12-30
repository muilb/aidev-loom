// Khung chung của các bộ dò (F08 R13): mỗi hệ một hàm thuần, nhận file ở gốc repo, trả phần của hệ đó. Bộ dò không biết các hệ khác;
// tên check, gộp và ghi chú trùng do `propose.ts` của `service-project-checks` lo. Lệnh lấy từ câu viết sẵn trong bộ dò, không ghép chữ đọc từ repo.
import type { ApiOutput } from '@aidev/contracts';

type Proposal = ApiOutput<'project.proposeChecks'>;
export type Ecosystem = Proposal['recognized'][number];
export type ProposalNote = Proposal['notes'][number];

/** File ở gốc repo tại commit cấu hình. */
export interface RootFiles {
  has(name: string): boolean;
  /** Tên mọi file ở gốc. */
  names: readonly string[];
  /** Nội dung của file khai trong `reads`; vắng file, quá cỡ hoặc không đọc được → undefined. */
  text(name: string): string | undefined;
}

/** Một lệnh viết sẵn và nơi đã dựa vào để đề xuất; `key` vắng = chỉ dựa vào việc có file. */
export interface ProposedCommand {
  run: string;
  file: string;
  key?: string;
}

export interface Detected {
  /** Gắn vào mọi check của hệ, để chạy riêng một check vẫn đủ gói. */
  setup?: ProposedCommand;
  /** Tên chưa có tiền tố, theo thứ tự sẽ ghi. */
  checks: readonly (ProposedCommand & { name: string })[];
  cacheDirs?: readonly string[];
  sharedCache?: Readonly<Record<string, string>>;
  notes?: readonly ProposalNote[];
}

export interface Detector {
  ecosystem: Ecosystem;
  /** File cần đọc nội dung; file khác chỉ biết có hay không. */
  reads: readonly string[];
  /** null = repo không thuộc hệ này. Có hệ mà không có check nào vẫn trả kết quả. `unreadable` = có file mà nội dung không dùng được. */
  detect(files: RootFiles): Detected | 'unreadable' | null;
}
