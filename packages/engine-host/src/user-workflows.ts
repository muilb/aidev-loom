// Workflow của người dùng (F05 R1, R3; T-05-19): `<AIDEV_HOME>/workflows/*.yaml` và file prompt dưới thư mục đó. Đọc lại mỗi lần hỏi, vì
// người dùng sửa được file ngoài app (F05 R10); `user-source.ts` giữ kết quả khi nội dung chưa đổi. Không tạo thư mục.
import fs from 'node:fs';
import path from 'node:path';
import { UserWorkflowPathSchema, WORKFLOW_LIMITS, WORKFLOW_LIST_MAX, WORKFLOW_TRUST_LIMITS } from '@aidev/contracts';
import { overLimitSkips, type PromptBlob, type UserWorkflowSource } from '@aidev/service-workflow-catalog';
import { badSegment, dirPromptFile, type PromptFileSource, promptText, readInside } from './prompt-files.ts';
import { type UserWorkflowText, userWorkflowSource } from './user-source.ts';
import { WORKFLOWS_DIR } from './workflows.ts';

const yamlNames = (dir: string): string[] => fs.readdirSync(dir).filter((n) => /\.ya?ml$/i.test(n)).sort();

function readFile(dir: string, name: string): UserWorkflowText {
  const file = `${WORKFLOWS_DIR}/${name}`;
  const data = readInside(dir, name, WORKFLOW_LIMITS.maxFileBytes);
  if (data === null) return { file, reason: 'invalid', message: 'Không đọc được file, hoặc file trỏ ra ngoài thư mục workflows' };
  if (data.length > WORKFLOW_LIMITS.maxFileBytes) return { file, reason: 'too_large', message: `File lớn hơn ${WORKFLOW_LIMITS.maxFileBytes / 1024} KB` };
  return { file, text: data.toString('utf8') };
}

/** Tên mọi file workflow, kể cả phần quá số lượng app nạp; chưa có thư mục hay không đọc được → rỗng. */
export function workflowFileNames(dir: string): string[] {
  try {
    return yamlNames(dir);
  } catch {
    return [];
  }
}

/** Chưa có thư mục → rỗng; thư mục không đọc được → một dòng bị bỏ qua, danh mục vẫn có built-in và project. */
export function readUserWorkflowTexts(dir: string): UserWorkflowText[] {
  try {
    const names = yamlNames(dir);
    return [...names.slice(0, WORKFLOW_LIST_MAX).map((n) => readFile(dir, n)), ...overLimitSkips(names.slice(WORKFLOW_LIST_MAX).map((n) => `${WORKFLOWS_DIR}/${n}`))];
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT' ? [] : [{ file: `${WORKFLOWS_DIR}/`, reason: 'invalid', message: 'Không đọc được thư mục workflows' }];
  }
}

export interface UserWorkflows extends UserWorkflowSource, PromptFileSource {
  /** Thư mục `<AIDEV_HOME>/workflows`; có thể chưa có. */
  dir: string;
  /** File prompt trong thư mục của người dùng, cho bản đang soạn; không có, hay trỏ ra ngoài → null. */
  promptText(file: string): string | null;
  /** Như `promptText` nhưng kèm lý do khi không đọc được, và đường dẫn hiện ở màn xác nhận (`workflows/…`). */
  promptBlob(file: string): PromptBlob;
  /** Chữ gốc của file workflow `workflows/<tên>` như `read` vừa trả; không còn đọc được → null. */
  yamlText(file: string): string | null;
}

function promptBlob(dir: string, file: string): PromptBlob {
  const segments = file.split(/[\\/]/);
  const shown = `${WORKFLOWS_DIR}/${segments.join('/')}`;
  if (segments.some(badSegment) || !UserWorkflowPathSchema.safeParse(shown).success) return { path: null, problem: 'invalid_path' };
  // Quá trần thì `data` dài hơn trần một byte: đủ để biết là file quá lớn.
  const data = readInside(dir, file, WORKFLOW_TRUST_LIMITS.promptBytes);
  return data === null ? { path: shown, problem: 'missing' } : { path: shown, bytes: data.length, data };
}

export function userWorkflows(home: string): UserWorkflows {
  const dir = path.join(home, WORKFLOWS_DIR);
  return {
    dir,
    ...userWorkflowSource({ read: () => readUserWorkflowTexts(dir) }),
    promptFile: dirPromptFile(dir, 'user'),
    promptText: (file) => promptText(dir, file),
    promptBlob: (file) => promptBlob(dir, file),
    yamlText(file) {
      const f = readFile(dir, file.slice(WORKFLOWS_DIR.length + 1));
      return 'text' in f ? f.text : null;
    },
  };
}
