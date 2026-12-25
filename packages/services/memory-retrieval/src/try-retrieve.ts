// Query `memory.tryRetrieve` (F15 R57 phần Phase 2; T-15-16): chạy từng chiến lược trên kho hiện tại của project và đóng khối như
// `select` (T-15-10), không cần session. Không ghi `memory_usage`, không lưu khối, không gọi Jev; chỉ dựng index (cache) khi thiếu.
import {
  type ApiOutput, type ApiParsedInput, MEMORY_PAGE_MAX, memoryCapTokens, type MemoryConfig, type MemoryLoadRef, type MemorySource, redactSecrets, type RetrievalContext,
} from '@aidev/contracts';
import { packMemory } from './packer.ts';
import { bodiesOf, requestFiles, strategy, usageRows } from './select.ts';
import type { MemoryIndexes } from './indexes.ts';
import { fail, publicId } from './public.ts';
import { safeLine } from './text.ts';
import { retrieveVerified, type VerifyMarker } from './verify.ts';

export interface TryRetrieveDeps {
  sources: { team: MemorySource; episodes: MemorySource; personal: MemorySource };
  indexes: MemoryIndexes;
  verify: VerifyMarker | undefined;
}

type Output = ApiOutput<'memory.tryRetrieve'>;

export async function tryRetrieve(d: TryRetrieveDeps, ref: MemoryLoadRef, config: MemoryConfig, input: ApiParsedInput<'memory.tryRetrieve'>): Promise<Output> {
  const { active, shadow } = config.retrieval;
  const level = input.level ?? config.level;
  // Chưa biết model của bước nào: trần theo cửa sổ mặc định (R46).
  const capTokens = memoryCapTokens(level, undefined);
  const ctx: RetrievalContext = {
    projectId: ref.projectId, request: input.request, sessionTitle: '', stepId: '', role: '', workflowId: '', diffFiles: input.files, requestFiles: requestFiles(input.request), findings: [], level,
  };
  const sources = [d.sources.team, ...(config.sources.episodes ? [d.sources.episodes] : []), d.sources.personal];

  return d.indexes.open({ ref, sources }, async (view) => {
    // Thiếu một nguồn thì kết quả khác hẳn lúc chạy thật: báo lỗi, không trả danh sách thiếu.
    for (const s of Object.values(view.sources)) if (s.state === 'failed') throw s.error;
    const results: Output['results'] = [];
    for (const id of new Set(input.strategies ?? [active, ...shadow])) {
      const known = strategy(id, view.unit);
      if (!known) throw fail('invalid_input', 'strategy_unknown', `Không có chiến lược ${id}`);
      const mark: VerifyMarker = d.verify ?? (() => Promise.resolve(new Map()));
      const { selection, units } = await retrieveVerified((u) => strategy(id, u) ?? known, view.unit, (us) => mark(ref, us), ctx, view.indexes, capTokens);
      const bodies = level === 'deep' ? await bodiesOf(sources, ref, selection) : new Map<string, string>();
      const packed = packMemory(selection, (x) => {
        const [u, body] = [units(x), bodies.get(x)];
        return u && body !== undefined ? { ...u, body } : u;
      }, capTokens, level);
      results.push({
        strategy: id,
        mode: id === active ? 'active' : shadow.includes(id) ? 'shadow' : 'manual',
        // Đúng những mục `select` sẽ ghi vào `memory_usage`: đã chèn, hoặc bị cắt vì hết trần.
        items: usageRows(selection, id, view.unit, { placed: packed.placed, cut: new Set(packed.cut) }).slice(0, MEMORY_PAGE_MAX).map((r) => ({
          unitId: publicId(r.unitId), title: safeLine(view.unit(r.unitId)?.title ?? '', 200) || publicId(r.unitId), level: r.level ?? 'summary', score: r.score ?? 0, signals: r.signals, cut: r.reason === 'budget',
        })),
        tokensEst: packed.tokensEst,
        block: packed.text === null ? null : redactSecrets(packed.text),
      });
    }
    return { level, capTokens, results };
  });
}
