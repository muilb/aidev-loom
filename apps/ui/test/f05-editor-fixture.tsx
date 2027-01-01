// Dựng màn soạn workflow trong khung F16 thật với engine giả, cho các test của T-05-30 và T-05-31.
import { ApiFailure, apiError, type ApiInput, type AppSettings } from '@aidev/contracts';
import { EditorView } from '@codemirror/view';
import { act, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { beforeAll, expect } from 'vitest';
import { createFakeEngine, type FakeHandlers } from '../src/dev/fake-engine.ts';
import { createFakeNewSession, FAKE_CHAT_WORKFLOW } from '../src/dialogs/new-session/fake.ts';
import { createFakeProjects, defaultFakeProjects, FAKE_PROJECT_IDS } from '../src/screens/projects/fake.ts';
import { createFakeSettings, defaultFakeSettings } from '../src/screens/settings/fake.ts';
import type { WorkflowText } from '../src/screens/workflows/editor/yaml-text.ts';
import { createFakeWorkflows, type FakeWorkflowsOptions } from '../src/screens/workflows/fake.ts';
import { yamlOf } from '../src/screens/workflows/fake-mine.ts';
import { installDomStubs, preloadEditor, renderShellApp } from './shell/helpers.tsx';

beforeAll(preloadEditor, 20_000);

export function stubEditorDom() {
  installDomStubs();
  // Trong shadow root, ô soạn đang có focus dùng lệnh này để hỏi vùng chọn; jsdom không có.
  document.execCommand = () => false;
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
}

/** Hai bước agent, mỗi bước một file prompt. */
export const TWO: WorkflowText = yamlOf({ ...FAKE_CHAT_WORKFLOW, id: 'cua-toi', title: 'Bản của tôi' }, [{ id: 'soat' }, { id: 'sua' }]);
export const MINE = { source: 'user', id: 'cua-toi' } as const;

export interface OpenOpts {
  workflows?: FakeWorkflowsOptions;
  chosen?: AppSettings['ui']['workflows']['workflow'];
  lng?: 'vi' | 'ja';
  over?(real: ReturnType<typeof createFakeWorkflows>): FakeHandlers;
}

export async function openEditor({ workflows = { mine: [TWO] }, chosen = MINE, lng = 'vi', over }: OpenOpts = {}) {
  const base = defaultFakeSettings();
  const settings = createFakeSettings({ ...base, ui: { ...base.ui, lastScreen: 'workflows', selectedProjectId: FAKE_PROJECT_IDS.webShop, workflows: { projectId: null, workflow: chosen } } });
  const fake = createFakeWorkflows(workflows);
  const engine = createFakeEngine({ handlers: { ...createFakeProjects(defaultFakeProjects()).handlers, ...createFakeNewSession().handlers, ...settings.handlers, ...fake.handlers, ...over?.(fake) } });
  await renderShellApp(lng, { engine });
  await screen.findByRole('article', undefined, { timeout: 5000 });
  const calls = <N extends 'workflow.save' | 'workflow.source' | 'workflow.list' | 'workflow.export'>(name: N) => engine.calls.filter((c) => c.name === name).map((c) => c.input as ApiInput<N>);
  return { engine, fake, calls, user: userEvent.setup() };
}

export const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
/** Đợi app xem xong là chưa có file đó rồi mới tạo. */
export const createFile = async (user: { click(el: Element): Promise<void> }) => user.click(await screen.findByRole('button', { name: 'Tạo file prompt' }));
export const tab = (name: string | RegExp) => screen.getByRole('tab', { name });
export const fail = (code: Parameters<typeof apiError>[0], rest: Parameters<typeof apiError>[2] = {}) => (): never => {
  throw new ApiFailure(apiError(code, 'câu của engine', rest));
};

/** Ô soạn của tab đang mở. */
export const editor = () =>
  waitFor(
    () => {
      const el = document.querySelector('[role=tabpanel]:not([hidden]) .code-editor')?.shadowRoot?.querySelector<HTMLElement>('.cm-editor');
      const view = el ? EditorView.findFromDOM(el) : null;
      if (!view) throw new Error('chưa có ô soạn');
      return view;
    },
    { timeout: 5000 },
  );
export const text = async () => (await editor()).state.doc.toString();
export async function replace(from: string | RegExp, to: string) {
  const view = await editor();
  const now = view.state.doc.toString();
  const next = now.replace(from, to);
  expect(next).not.toBe(now);
  act(() => view.dispatch({ changes: { from: 0, to: now.length, insert: next } }));
}
export const saveError = () => document.querySelector('.wf-save-error')?.textContent ?? '';
