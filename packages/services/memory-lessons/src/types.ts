// Đầu vào và đầu ra của phần dựng file bài học (F15 R39). Hàm thuần: không DB, không git, không giờ hệ thống.
import type { MemoryLessonEdit, SourceRef } from '@aidev/contracts';

/** Ngôn ngữ của các nhãn trong file, theo ngôn ngữ app của người tạo. Nội dung ghi nhớ giữ nguyên ngôn ngữ của nó (R19). */
export type LessonLang = 'vi' | 'ja';

/** Nội dung một ghi nhớ (R36). Chữ đã che khoá và bỏ khối code lúc lưu. Ghi nhớ gộp thì có nhiều nguồn, nhiều thẻ. */
export interface LessonNote {
  outcome: 'success' | 'failure';
  title: string;
  what: string;
  why: string;
  next: string;
  paths: readonly string[];
  tags: readonly string[];
  sources: readonly SourceRef[];
  cards: readonly string[];
}

/** `new`: mục mới. `update`: viết lại mục đã có. `supersede`: mục mới thay mục cũ. `deprecate`: chỉ đánh dấu bỏ mục cũ, không thêm mục. */
export type LessonAction = { kind: 'new' } | { kind: 'update' | 'supersede' | 'deprecate'; id: string };

/** Một bài học đã chọn. Phần người dùng chưa sửa thì để trống, app tự gợi ý. */
export interface LessonChoice {
  key: string;
  note: LessonNote;
  /** Người chốt và ngày chốt của riêng bài này; vắng = theo `LessonStamp`. */
  decided?: Pick<LessonStamp, 'decidedBy' | 'date'> | undefined;
  id?: MemoryLessonEdit['id'];
  type?: MemoryLessonEdit['type'];
  summary?: MemoryLessonEdit['summary'];
  action?: LessonAction | undefined;
  /** Nguồn người chốt thêm: link PR hoặc đường dẫn trong repo. */
  source?: MemoryLessonEdit['source'];
  /** `id` các mục có thể mâu thuẫn mà người chốt vẫn giữ (R17, R41). */
  conflicts?: readonly string[] | undefined;
}

/** Phần chung của một lần chốt. `date` dạng `YYYY-MM-DD`, do trạm hay máy chốt điền. */
export interface LessonStamp {
  decidedBy: string;
  date: string;
  sprint?: string | undefined;
  lang: LessonLang;
  /** Repo ở commit base, để kiểm nguồn gõ tay: địa chỉ remote và mọi đường dẫn file. Vắng phần nào thì không kiểm phần đó. */
  repo?: { remote?: string | null; files?: readonly string[] } | undefined;
}

/** File `.md` trong `.aidev/memory/` ở commit base, kể cả file sai định dạng. */
export type LessonStore = readonly { path: string; text: string }[];

export type LessonIssueCode =
  | 'incomplete' | 'no_summary' | 'no_source' | 'bad_source' | 'body_too_large' | 'bad_id' | 'id_taken' | 'target_missing' | 'target_conflict' | 'secret' | 'invalid';
/** `key`: bài học có lỗi; bài học đó không có file nào trong kết quả. `field`, `bytes` có khi biết. */
export interface LessonIssue { key: string; code: LessonIssueCode; field?: string; bytes?: number }

export interface LessonFile {
  path: string;
  /** null = file mới. */
  before: string | null;
  content: string;
  /** Bài học làm file này đổi. Bỏ chọn bài học nào thì dựng lại, không tự bớt dòng ở đây. */
  keys: string[];
  /** Phần thêm vào có ký tự không nhìn thấy: màn xem trước mặc định không chọn. */
  hidden: boolean;
}

export interface LessonPlan {
  /** Theo thứ tự đường dẫn; cùng đầu vào thì cùng kết quả từng byte. */
  files: LessonFile[];
  /** Số byte thân của mỗi bài học có mục riêng, để hiện phần còn lại tới trần 2 KB. */
  bodyBytes: Record<string, number>;
  issues: LessonIssue[];
  /** Bài học vẫn dựng được nhưng mục đầy: bỏ bao nhiêu tag, đường dẫn hay nguồn. */
  cuts: LessonCut[];
}
export interface LessonCut { key: string; field: 'tags' | 'paths' | 'sources'; count: number }
