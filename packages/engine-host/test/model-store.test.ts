import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelInfo } from '@aidev/contracts';
import type { ListedProvider } from '@aidev/kernel';
import { claudeLike } from '@aidev/kernel/testing';
import { createModelLists } from '@aidev/service-agents';
import { createModelStore, MODEL_LISTS_FILE } from '../src/model-store.ts';
import { createProviders } from '../src/providers.ts';

const MODEL: ModelInfo = { id: 'm-1', family: 'm', capabilities: { structuredOutput: true, effort: [] }, costTier: 'mid' };
let home: string;
const file = () => path.join(home, MODEL_LISTS_FILE);

beforeEach(() => (home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev models '))));
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

describe('engine-host — model-lists.json (F12 R6, T-16-62)', () => {
  it('cất rồi mở lại app vẫn còn; dấu tài khoản không nằm nguyên trong file, hai máy ra hai dấu khác nhau', () => {
    createModelStore(home).save('claude', 'dau-an', { readAt: 7, models: [MODEL] });
    expect(createModelStore(home).load('claude', 'dau-an')).toEqual({ readAt: 7, models: [MODEL], mine: true });
    expect(fs.readdirSync(home)).toEqual([MODEL_LISTS_FILE]);
    const first = JSON.parse(fs.readFileSync(file(), 'utf8'));
    expect(JSON.stringify(first)).not.toContain('dau-an');
    fs.rmSync(file());
    createModelStore(home).save('claude', 'dau-an', { readAt: 7, models: [MODEL] });
    expect(JSON.parse(fs.readFileSync(file(), 'utf8')).items.claude.account).not.toBe(first.items.claude.account);
  });

  it('dấu tài khoản khác → trả kèm `mine: false`; `drop` → xoá khỏi file, giữ provider khác', () => {
    const store = createModelStore(home);
    store.save('claude', 'an', { readAt: 7, models: [MODEL] });
    store.save('codex', 'an', { readAt: 8, models: [MODEL] });
    expect(store.load('claude', 'binh')).toMatchObject({ readAt: 7, mine: false });
    store.drop('claude');
    expect(store.load('claude', 'an')).toBeUndefined();
    expect(Object.keys(JSON.parse(fs.readFileSync(file(), 'utf8')).items)).toEqual(['codex']);
    store.drop('codex');
    expect(createModelStore(home).load('codex', 'an')).toBeUndefined();
  });

  it.each([['hỏng', '{"salt":'], ['null', 'null'], ['khác khuôn', '{"claude":{"models":[]}}'], ['chuỗi ngẫu nhiên quá ngắn', '{"salt":"ngan","items":{}}'], ['mục sai', '{"salt":"0123456789abcdef","items":{"claude":{"account":1},"x":null}}']])(
    'file %s → coi như chưa có, không lỗi, ghi lại được', (_name, text) => {
      fs.writeFileSync(file(), text);
      const store = createModelStore(home);
      expect(store.load('claude', 'an')).toBeUndefined();
      store.save('claude', 'an', { readAt: 7, models: [MODEL] });
      expect(createModelStore(home).load('claude', 'an')?.readAt).toBe(7);
      expect(JSON.parse(fs.readFileSync(file(), 'utf8')).salt.length).toBeGreaterThanOrEqual(16);
    },
  );

  it('file tạm sót lại → bỏ đi rồi ghi file mới, không ghi vào file có sẵn', () => {
    const other = path.join(home, 'file-khac');
    fs.writeFileSync(other, 'giu nguyen');
    fs.linkSync(other, `${file()}.tmp`);
    createModelStore(home).save('claude', 'an', { readAt: 7, models: [MODEL] });
    expect(createModelStore(home).load('claude', 'an')?.readAt).toBe(7);
    expect(fs.readFileSync(other, 'utf8')).toBe('giu nguyen');
    expect(fs.readdirSync(home).sort()).toEqual(['file-khac', MODEL_LISTS_FILE]);
  });

  it('không ghi được → báo lỗi ra ngoài, bản nhớ trong lần mở này vẫn dùng được', () => {
    const errors: unknown[] = [];
    const store = createModelStore(path.join(home, 'khong-co'), (e) => errors.push(e));
    store.save('claude', 'an', { readAt: 7, models: [MODEL] });
    expect(errors).toHaveLength(1);
    expect(store.load('claude', 'an')?.readAt).toBe(7);
  });

  it('F18 R11: giữ nguyên phần nhận ảnh, cả khi model ghi rõ là không nhận', () => {
    const [yes, no] = [{ image: true, imageTokens: { patch: 28, maxEdge: 1568, maxTokens: 1600 } }, { image: false }]
      .map((image, i): ModelInfo => ({ ...MODEL, id: `m-${i}`, capabilities: { ...MODEL.capabilities, ...image } })) as [ModelInfo, ModelInfo];
    createModelStore(home).save('claude', 'an', { readAt: 7, models: [yes, no] });
    expect(createModelStore(home).load('claude', 'an')?.models).toEqual([yes, no]);
  });

  it('F18 R11: file nhớ của bản app cũ chưa có phần nhận ảnh → coi là chưa biết, đọc lại ngay và cất bản mới', async () => {
    createModelStore(home).save('claude', 'an', { readAt: 7, models: [MODEL] });
    const fresh: ModelInfo = { ...MODEL, capabilities: { ...MODEL.capabilities, image: false } };
    const readModels = vi.fn(async () => [fresh]);
    const provider = { ...claudeLike(), fallbackModels: [], accountMark: () => 'an', readModels } as unknown as ListedProvider;
    const lists = createModelLists({ store: createModelStore(home), now: () => 8 });
    const image = () => lists.view(provider).models.map((m) => m.capabilities.image);
    expect(image()).toEqual([undefined]);
    await vi.waitFor(() => expect(image()).toEqual([false]));
    expect(readModels).toHaveBeenCalledTimes(1);
    expect(createModelStore(home).load('claude', 'an')).toEqual({ readAt: 8, models: [fresh], mine: true });
  });

  it('nối thật: mở app lần hai trả ngay danh sách của lần đầu, không chờ CLI', async () => {
    let answer: (() => void) | undefined;
    const open = (hang: boolean) =>
      createProviders({
        e2e: false, resourcesPath: '', isPackaged: false, aidevHome: home,
        claude: {
          env: { ANTHROPIC_API_KEY: 'gia' }, homeDir: home,
          query: () => ({
            close: () => undefined,
            supportedModels: () => new Promise((ok) => { answer = () => ok([{ value: 'm-1', displayName: 'M', description: '' }] as never); if (!hang) answer(); }),
            async *[Symbol.asyncIterator]() { /* không có tin nào */ },
          }),
        },
      });
    const first = await open(false);
    expect((await first.models('claude')).map((m) => m.id)).toEqual(['m-1']);
    const second = await open(true);
    expect((await second.models('claude')).map((m) => m.id)).toEqual(['m-1']);
    expect(second.modelList('claude')).toMatchObject({ pending: false, readAt: expect.any(Number) });
    expect(answer).toBeDefined();
  });
});
