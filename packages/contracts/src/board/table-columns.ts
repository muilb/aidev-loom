// Đoán cột nào vào ô nào theo tên cột tiếng Việt, Nhật và Anh (F17 R48). Chỉ nhận khi khớp cả tên, để không gán nhầm trong im lặng: cột không
// đoán được nằm ở phần "chưa dùng tới" và người dùng tự chọn.
import type { ColumnUse, TableRead } from './table.ts';

const NAMES: Record<Exclude<ColumnUse, 'append' | null>, string> = {
  title: `Tiêu đề, Tên việc, Tên công việc, Tên task, Việc, Công việc, Đầu việc, Việc cần làm, Hạng mục, Tác vụ, Chức năng, Tên chức năng, Tính năng,
    Title, Task, Task name, Name, Summary, Subject, Item, Feature, To do,
    件名, 題名, タイトル, タスク, タスク名, 作業, 作業名, 作業項目, 項目, 項目名, 機能, 機能名, 課題, 課題名`,
  request: `Yêu cầu, Mô tả, Mô tả chi tiết, Mô tả công việc, Nội dung, Nội dung công việc, Chi tiết,
    Description, Details, Detail, Request, Requirement, Requirements, Body, Content,
    内容, 作業内容, 詳細, 詳細内容, 説明, 概要, 要件, 要望, 依頼内容`,
  criteria: `Điều kiện xong, Điều kiện hoàn thành, Điều kiện nghiệm thu, Tiêu chí, Tiêu chí xong, Tiêu chí hoàn thành, Tiêu chí nghiệm thu,
    Acceptance criteria, Acceptance, Criteria, Definition of done, DoD, Done when,
    完了条件, 完了の条件, 完了基準, 受入条件, 受け入れ条件, 受入基準, 受け入れ基準`,
  size: 'Cỡ, Kích cỡ, Độ lớn, Size, T-shirt size, サイズ, 規模',
  assignee: `Người phụ trách, Phụ trách, Người làm, Người thực hiện, Người nhận, Người đảm nhận,
    Assignee, Assigned to, Owner, PIC, 担当, 担当者, 担当者名, 作業者`,
  workflow: 'Workflow, Quy trình, ワークフロー',
};

/** Bỏ dấu tiếng Việt, hoa thường, dấu câu, chữ rộng và hẹp. Dấu của kana (`ガ`) giữ nguyên. */
const nameKey = (name: string): string =>
  name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replaceAll('đ', 'd').replace(/[\p{P}\p{S}\p{White_Space}\p{Default_Ignorable_Code_Point}]/gu, '');

const USE_BY_KEY = new Map(Object.entries(NAMES).flatMap(([use, names]) => names.split(',').map((n) => [nameKey(n), use as ColumnUse] as const)));

/** Phần trong ngoặc ("Cỡ (S/M/L)", "担当者（PIC）") chỉ là chú thích. */
export const columnUseOf = (name: string): ColumnUse => USE_BY_KEY.get(nameKey(name)) ?? USE_BY_KEY.get(nameKey(name.replace(/[(（[【].*$/su, ''))) ?? null;

/** Hai cột cùng hợp một ô thì chỉ cột đầu được dùng, cột sau thành chưa dùng tới. Danh sách Markdown có sẵn hai cột cố định. */
export function guessColumns({ format, headerAt, columns }: Pick<TableRead, 'format' | 'headerAt' | 'columns'>): ColumnUse[] {
  if (format.kind === 'markdown_list') return ['title', 'request'];
  // Dán một cột không có tên: mỗi ô là một tiêu đề.
  if (headerAt === null && columns.length === 1) return ['title'];
  const uses = columns.map(columnUseOf);
  return uses.map((use, i) => (uses.indexOf(use) === i ? use : null));
}
