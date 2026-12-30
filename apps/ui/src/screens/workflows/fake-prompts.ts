// File prompt trên đĩa ở engine giả (F05 R6, R8; T-05-38), cùng luật và mã lỗi với `engine-host/src/workflow-opened.ts`.
import { ApiFailure, apiError, WORKFLOW_CHANGED, type ApiOutput, type ApiParsedInput, type WorkflowPromptDraft } from '@aidev/contracts';
import { fakeHash } from './fake-hash.ts';
import { fileKey, promptRefs, type WorkflowText } from './editor/yaml-text.ts';

/** File prompt có trên đĩa mà không workflow nào dùng; null = không đọc được đủ. */
export type FakeFiles = Readonly<Record<string, string | null>>;

export function createFakePrompts(workflows: () => readonly (readonly [string, WorkflowText])[], broken: boolean, files: FakeFiles) {
  const loose = new Map(Object.entries(files).map(([path, text]) => [fileKey(path), text]));
  /** undefined = không có file. */
  const text = (path: string): string | null | undefined => {
    const held = workflows().flatMap(([, w]) => w.prompts).find((p) => fileKey(p.path) === fileKey(path));
    return held ? held.text : loose.get(fileKey(path));
  };
  const usedBy = (path: string) => (broken ? null : workflows().filter(([, w]) => promptRefs(w.yaml).some((p) => fileKey(p) === fileKey(path))).map(([id]) => id));
  return {
    text,
    /** Ghi hay xoá (undefined) một file prompt lẻ. */
    put: (path: string, next: string | null | undefined) => void (next === undefined ? loose.delete(fileKey(path)) : loose.set(fileKey(path), next)),
    promptFile({ path }: ApiParsedInput<'workflow.promptFile'>): ApiOutput<'workflow.promptFile'> {
      const now = text(path);
      if (now === undefined) throw new ApiFailure(apiError('not_found', `Không có file ${path}`));
      if (now === null) throw new ApiFailure(apiError('unsupported', `Không đọc được đủ file ${path}`));
      return { text: now, hash: fakeHash(now), usedBy: usedBy(path) };
    },
    replaceable(id: string, prompts: readonly WorkflowPromptDraft[], opened: readonly { path: string; hash: string }[]): string[] {
      for (const { path, hash } of opened) {
        const now = text(path) ?? null;
        if (now !== null && now === prompts.find((p) => fileKey(p.path) === fileKey(path))?.text) continue;
        const fail = (reason: string) => new ApiFailure(apiError('conflict', `fake: ${path}`, { reason, details: { file: path } }));
        if (now === null || fakeHash(now) !== hash) throw fail(WORKFLOW_CHANGED);
        if (usedBy(path)?.every((user) => user === id) !== true) throw fail('prompt_in_use');
      }
      return opened.map((o) => fileKey(o.path));
    },
  };
}
