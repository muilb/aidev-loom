// Danh sách migration theo thứ tự. Thêm migration mới = thêm file `NNN_ten.ts` + một dòng ở đây.
// Không sửa migration đã phát hành; đổi schema bằng migration mới (02 §10.2).
import type { Migration } from '../migrate.ts';

export const MIGRATIONS: readonly Migration[] = [];
