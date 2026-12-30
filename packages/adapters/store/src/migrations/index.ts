// Danh sách migration theo thứ tự. Thêm migration mới = thêm file `NNN_ten.ts` + một dòng ở đây.
// Không sửa migration đã phát hành; đổi schema bằng migration mới (02 §10.2).
// SQL nằm trong module TS (không phải file .sql) để bundle engine không phải chép file kèm.
import type { Migration } from '../migrate.ts';
import { migration001 } from './001_phase1.ts';
import { migration002 } from './002_agent_turns_cost.ts';
import { migration003 } from './003_phase2.ts';
import { migration004 } from './004_workspace_pin.ts';
import { migration005 } from './005_resume_note.ts';
import { migration006 } from './006_decision_errors.ts';
import { migration007 } from './007_step_files_before.ts';
import { migration008 } from './008_board.ts';
import { migration009 } from './009_board_asking.ts';
import { migration010 } from './010_board_accept_seq.ts';
import { migration013 } from './013_board_plan.ts';

// CHƯA GỘP ĐƯỢC khi còn hai dòng này: 011 thuộc F10 (T-10-36), 012 thuộc F07 (T-07-04). DB đã lên 13 bằng bản giữ chỗ sẽ không bao giờ có
// bảng của hai migration đó. `schema013.test.ts` đỏ tới khi thay bằng bản thật.
const reserved = (version: number): Migration => ({ version, name: `giữ chỗ ${version}`, sql: '' });

export const MIGRATIONS: readonly Migration[] = [
  migration001, migration002, migration003, migration004, migration005, migration006, migration007, migration008, migration009, migration010,
  reserved(11), reserved(12), migration013,
];
