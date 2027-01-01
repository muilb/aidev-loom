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
import { migration011 } from './011_pr_feedback.ts';
import { migration012 } from './012_board_plan.ts';
import { migration013 } from './013_review.ts';
import { migration014 } from './014_board_accept_pr_head.ts';
import { migration015 } from './015_session_inputs.ts';
import { migration016 } from './016_session_archived_at.ts';
import { migration017 } from './017_pr_review_posts.ts';
import { migration018 } from './018_workflow_kits.ts';
import { migration019 } from './019_memory_notes.ts';
import { migration020 } from './020_board_notes.ts';
import { migration021 } from './021_memory_group_runs.ts';

export const MIGRATIONS: readonly Migration[] = [
  migration001, migration002, migration003, migration004, migration005, migration006, migration007, migration008, migration009, migration010,
  migration011, migration012, migration013, migration014, migration015, migration016, migration017, migration018, migration019, migration020,
  migration021,
];
