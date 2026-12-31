// Hỏi engine về file prompt mà bản đang soạn trỏ tới nhưng app chưa có chữ (F05 R6; T-05-38): có thì mở vào bản nháp, không thì nói vì sao.
import type { ApiOutput } from '@aidev/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { withFound, withRenamed, withReopened, withUsers } from './opened-prompts.ts';
import type { PromptFile } from './prompt-files.ts';
import { CHECK_AFTER_MS } from './useDraftCheck.ts';
import { refusedPrompt, type SaveWorkflow } from './useSaveWorkflow.ts';
import type { WorkflowDraftState } from './useWorkflowDraft.ts';
import { fileKey } from './yaml-text.ts';

/** `gone`: không có file; `unsupported`: có mà không mở được; `failed`: hỏi không được. */
export type Missing = { state: 'gone' | 'unsupported' } | { state: 'failed'; code: string };
type Answer = { file: ApiOutput<'workflow.promptFile'> } | Missing;

export interface OpenPrompts {
  /** Vì sao một file chưa có chữ; undefined = đang hỏi. */
  missing(key: string): Missing | undefined;
  retry(): void;
  /** Đọc lại file vừa bị từ chối khi Lưu vì đã đổi. */
  reopen(file: PromptFile, choice: 'load' | 'keep'): Promise<Missing | null>;
  /** Mang chữ sang file `to`; `taken` = đã có file tên đó, chưa đổi gì. */
  rename(file: PromptFile, to: string, done: (apply: () => void) => void): Promise<Missing | 'taken' | null>;
}

export function useOpenPrompts(state: WorkflowDraftState, files: readonly PromptFile[], save: SaveWorkflow): OpenPrompts {
  const engine = useEngine();
  const [answers, setAnswers] = useState<ReadonlyMap<string, Missing>>(new Map());
  const [round, setRound] = useState(0);
  const retry = useCallback(() => setRound((n) => n + 1), []);
  useEffect(() => engine.subscribe('workflows', retry), [engine, retry]);
  const latest = useRef(state);
  useEffect(() => {
    latest.current = state;
  });
  const ask = useCallback(
    async (path: string): Promise<Answer> => {
      try {
        return { file: await engine.call('workflow.promptFile', { path }) };
      } catch (err) {
        const { code } = toApiError(err);
        return code === 'not_found' ? { state: 'gone' } : code === 'unsupported' ? { state: 'unsupported' } : { state: 'failed', code };
      }
    },
    [engine],
  );

  const wanted = JSON.stringify(files.filter((f) => f.used && f.text === null && f.problem === null).map((f) => f.path));
  const before = useRef<string | null>(null);
  useEffect(() => {
    const paths = JSON.parse(wanted) as string[];
    // Vừa mở màn hay hỏi lại thì không phải chờ; đang gõ tên file thì chờ ngừng gõ.
    const typing = before.current !== null && before.current !== wanted;
    before.current = wanted;
    if (paths.length === 0) return;
    let current = true;
    const run = async () => {
      const all = await Promise.all(paths.map(async (path) => ({ path, answer: await ask(path) })));
      // Tên file đã đổi tiếp: câu trả lời này của tên cũ.
      if (!current) return;
      const found = all.flatMap(({ path, answer }) => ('file' in answer ? [{ path, file: answer.file }] : []));
      // Chưa sửa gì mà bản đã lưu thiếu chữ của file: không tạo bản nháp thay người dùng, đọc lại bản đã lưu.
      const { dirty, edit, retry: reread } = latest.current;
      if (found.length > 0 && dirty) edit((now) => withFound(now, found));
      else if (found.length > 0) reread();
      // Bản đã lưu vẫn không đưa ra chữ của file này thì coi như không mở được.
      setAnswers(new Map(all.flatMap(({ path, answer }) => ('file' in answer ? (dirty ? [] : [[fileKey(path), { state: 'unsupported' }] as const]) : [[fileKey(path), answer] as const]))));
    };
    const id = setTimeout(() => void run(), typing ? CHECK_AFTER_MS : 0);
    return () => {
      current = false;
      clearTimeout(id);
    };
  }, [ask, wanted, round]);

  // Engine từ chối vì workflow khác đang dùng file: hỏi lại để nêu được tên.
  useEffect(() => {
    const refused = refusedPrompt(save.error);
    if (refused?.why !== 'inUse') return;
    void ask(refused.path).then((a) => 'file' in a && latest.current.edit((now) => withUsers(now, fileKey(refused.path), a.file.usedBy)));
  }, [ask, save.error]);

  return {
    missing: (key) => answers.get(key),
    retry,
    async reopen(file, choice) {
      const answer = await ask(file.path);
      if (!('file' in answer) && answer.state !== 'gone') return answer;
      latest.current.edit((now) => withReopened(now, file, choice, 'file' in answer ? answer.file : null));
      save.clear();
      return 'file' in answer ? null : answer;
    },
    async rename(file, to, done) {
      const answer = await ask(to);
      if ('file' in answer || answer.state === 'unsupported') return 'taken';
      if (answer.state === 'failed') return answer;
      done(() => latest.current.edit((now) => withRenamed(now, file.key, to)));
      save.clear();
      return null;
    },
  };
}
