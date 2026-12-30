// Ca kiểm chung về ảnh đính kèm (F18 R15).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgentImage } from '@aidev/contracts';
import type { BaseHarness, ContractCase, TurnSpec } from './case.ts';
import { assertTurnInvariants, runTurn, terminalOf } from './turn.ts';

/**
 * Provider có nhận ảnh không (F18 R11, R15):
 * - hàm: có nhận; `sent()` = ảnh vendor nhận ở lượt cuối, theo thứ tự (`null` = lượt chưa mở);
 * - `none`: không nhận; khi đó mọi model phải khai `image: false`, để lõi không gửi ảnh tới đây;
 * - `unobservable`: chạy thật với vendor nên không xem được phần đã gửi; bản phát lại kiểm thay.
 */
export type ImageSupport = (() => TurnSpec & { sent(): readonly { mediaType?: string; bytes: Uint8Array }[] | null }) | 'none' | 'unobservable';

export interface ImageHarness {
  /** Bắt buộc khai: thiếu thì ảnh có thể mất mà không test nào báo. */
  images: ImageSupport;
}

/** F18 R15: ảnh tới vendor đủ, đúng thứ tự; ảnh không đọc được thì lượt báo lỗi, không chạy thiếu ảnh. */
export function imageCases(h: BaseHarness & ImageHarness): ContractCase[] {
  const { images } = h;
  if (images === 'unobservable') return [];
  if (images === 'none') {
    return [{
      name: 'F18 R11: không nhận ảnh → mọi model khai `image: false`',
      async run() {
        const open = (await h.basic().provider.listModels()).filter((m) => m.capabilities.image !== false).map((m) => m.id);
        assert.deepEqual(open, [], 'model không khai thì lõi vẫn gửi ảnh, và provider này sẽ bỏ mất');
      },
    }];
  }
  const withFiles = async (run: (files: AgentImage[]) => Promise<void>): Promise<void> => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-anh-'));
    try {
      const files = (['image/png', 'image/jpeg'] as const).map((mediaType, i): AgentImage => {
        const file = path.join(dir, `ảnh ${i + 1}`);
        fs.writeFileSync(file, Buffer.from([0, 255, i, 10, 13]));
        return { kind: 'image', path: file, mediaType };
      });
      await run(files);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
  return [
    {
      name: 'AC-18-08, F18 R15: hai ảnh tới vendor đủ byte, đúng thứ tự',
      run: () => withFiles(async (files) => {
        const s = images();
        const { events } = await runTurn(s.provider, h.input({ ...s.input, attachments: files }));
        assertTurnInvariants(events);
        assert.equal(terminalOf(events)?.type, 'done', JSON.stringify(terminalOf(events)));
        const sent = s.sent() ?? [];
        assert.deepEqual(sent.map((x) => Buffer.from(x.bytes)), files.map((f) => fs.readFileSync(f.path)));
        for (const [i, x] of sent.entries()) if (x.mediaType !== undefined) assert.equal(x.mediaType, files[i]?.mediaType);
      }),
    },
    {
      name: 'F18 R11, R15: một ảnh không đọc được → error internal nói ảnh thứ mấy, không lộ đường dẫn; vendor không nhận lượt nào',
      run: () => withFiles(async (files) => {
        const s = images();
        fs.rmSync(files[1]?.path ?? '');
        const { events } = await runTurn(s.provider, h.input({ ...s.input, attachments: files }));
        assertTurnInvariants(events);
        const end = terminalOf(events);
        assert.ok(end?.type === 'error' && end.code === 'internal', JSON.stringify(end));
        assert.match(end.message, /ảnh thứ 2/);
        assert.ok(!end.message.includes(path.basename(path.dirname(files[1]?.path ?? ''))), end.message);
        assert.equal(s.sent(), null, 'lượt vẫn mở dù thiếu ảnh');
      }),
    },
  ];
}
