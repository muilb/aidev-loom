// @vitest-environment jsdom
// Dòng ghi nhớ tạm dưới hội thoại (F15 R36): bước bị bỏ qua vì sao, ghi nhớ nào không lưu hết.
import type { StepView } from '@aidev/contracts';
import { cleanup, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeStep } from '../fake/steps.ts';
import { fakeId, fakeTranscript, registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { ConversationTab } from './ConversationTab.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const S1 = fakeId(201);
const STEPS: StepView[] = [
  fakeStep('code', { run: 1, state: 'passed', attempts: 1 }),
  fakeStep('hoc', { run: 2, state: 'passed', attempts: 1, notes: { saved: 1, extra: 2 } }),
  fakeStep('ghi-nho', { run: 3, state: 'skipped', attempts: 1, notes: { off: 'team' } }),
  fakeStep('hoc-lai', { run: 4, state: 'skipped', attempts: 2, notes: { off: 'budget' } }),
  fakeStep('tu-viet', { run: 5, state: 'passed', attempts: 2, notes: { off: 'project' } }),
  fakeStep('hong', { run: 6, state: 'passed', attempts: 1, notes: { off: 'save_failed' } }),
];

function show(lng: 'vi' | 'ja' = 'vi', stepRunId?: string) {
  const engine = createFakeEngine();
  registerFakeTranscript(engine, new Map([[S1, fakeTranscript(S1, 1)]]));
  return renderWithEngine(<ConversationTab sessionId={S1} steps={STEPS} {...(stepRunId === undefined ? {} : { stepRunId })} />, { engine, lng });
}

describe('dòng ghi nhớ tạm ở tab Hội thoại', () => {
  it('nói bước nào bị bỏ qua vì sao, và bỏ mấy ghi nhớ; bước bình thường không có dòng', async () => {
    show();
    expect(await screen.findByText('Bước hoc: đã lưu 1 ghi nhớ tạm, bỏ 2 vì mỗi session chỉ giữ tối đa 3.')).toBeTruthy();
    expect(screen.getByText(/^Bước ghi-nho bị bỏ qua, không lưu ghi nhớ tạm: nhóm đã tắt ghi nhớ tạm/)).toBeTruthy();
    expect(screen.queryByText(/^Bước code/)).toBeNull();
  });

  it('bước chạy lại mà bị bỏ qua → nói không lưu thêm, vì ghi nhớ lần trước vẫn còn', async () => {
    show();
    expect(await screen.findByText('Bước hoc-lai chạy lại thì bị bỏ qua, không lưu thêm ghi nhớ tạm: session sắp hết budget.')).toBeTruthy();
    cleanup();
    show('ja');
    expect(await screen.findByText('ステップ hoc-lai は再実行時にスキップされ、一時メモは追加で保存されません：セッションの予算が残りわずかです。')).toBeTruthy();
  });

  it('bước chạy xong mà ghi nhớ không được lưu → nói có trả mà không lưu, không nói bước bị bỏ qua', async () => {
    show();
    expect(await screen.findByText('Bước tu-viet có trả ghi nhớ tạm nhưng app không lưu: project đã tắt ghi nhớ tạm.')).toBeTruthy();
    expect(screen.getByText('Bước hong có trả ghi nhớ tạm nhưng app không lưu: app gặp lỗi lúc lưu, kết quả của bước không bị ảnh hưởng.')).toBeTruthy();
    cleanup();
    show('ja');
    expect(await screen.findByText('ステップ tu-viet は一時メモを返しましたが、保存されませんでした：プロジェクトで一時メモがオフになっています。')).toBeTruthy();
  });

  it('lọc theo bước → chỉ dòng của bước đó; tiếng Nhật', async () => {
    show('ja', fakeId(2, '01R'));
    expect(await screen.findByText(/^ステップ hoc：一時メモを 1 件保存しました/)).toBeTruthy();
    expect(screen.queryByText(/ghi-nho/)).toBeNull();
  });
});
