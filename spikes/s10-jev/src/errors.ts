// S10 (5): hành vi lỗi 413 / 400 max_tokens_exceeded / 429 / 529 của profile typesafe.
// Chạy: node spikes/s10-jev/src/errors.ts <big413|state400k|maxTokens|burst N>
import { BASE, callsUsed, raw, recordFixture, show } from './raw.ts';
import type { RawResult } from './raw.ts';

const SYS = `${BASE.typesafe}/v1/systemone`;
const Q = { q: { type: 'noul', instructions: 'Does this text mention a refund?' } };
const WORDS = 'the quick brown fox jumps over lazy dogs while engineers review pull requests and fix flaky tests in the billing module ';

function text(chars: number): string {
  return WORDS.repeat(Math.ceil(chars / WORDS.length)).slice(0, chars);
}

function bodyNote(chars: number): { model: string; state: string; questions: typeof Q } {
  return { model: 'jev-latest', state: `<${chars} ký tự văn bản lặp — lược trong fixture>`, questions: Q };
}

async function big413(): Promise<void> {
  const chars = 33 * 1024 * 1024;
  const r = await raw('POST', SYS, { model: 'jev-latest', state: text(chars), questions: Q }, { tag: 'errors:413', timeoutMs: 120_000 });
  show('413 (body > 32 MiB)', r);
  recordFixture('typesafe-413-body-too-large', { method: 'POST', url: SYS, body: bodyNote(chars), note: 'body ≈ 33 MiB' }, r);
}

async function state400k(): Promise<void> {
  const chars = 400_000;
  const r = await raw('POST', SYS, { model: 'jev-latest', state: text(chars), questions: Q }, { tag: 'errors:400k' });
  show('state 400 000 ký tự (trần F14 R10)', r);
  recordFixture('typesafe-state-400k-chars', { method: 'POST', url: SYS, body: bodyNote(chars), note: 'state = trần maxStateChars' }, r);
}

async function maxTokens(): Promise<void> {
  const chars = 1_500_000;
  const r = await raw('POST', SYS, { model: 'jev-latest', state: text(chars), questions: Q }, { tag: 'errors:maxtokens', timeoutMs: 120_000 });
  show('state 1.5 M ký tự (> context 262 144 token)', r);
  recordFixture('typesafe-400-max-tokens', { method: 'POST', url: SYS, body: bodyNote(chars), note: 'vượt context' }, r);
}

async function burst(n: number): Promise<void> {
  const body = { model: 'jev-latest', state: 'Refund please.', questions: Q };
  const results: RawResult[] = await Promise.all(Array.from({ length: n }, () => raw('POST', SYS, body, { tag: 'errors:burst' })));
  const by: Record<number, number> = {};
  for (const r of results) by[r.status] = (by[r.status] ?? 0) + 1;
  const ms = results.map((r) => r.ms).sort((a, b) => a - b);
  console.log(`burst ${n}: ${JSON.stringify(by)}; ms p50 ${ms[Math.floor(n / 2)]} max ${ms.at(-1)}`);
  const limited = results.find((r) => r.status === 429 || r.status === 529);
  if (limited) {
    show('burst lỗi', limited);
    recordFixture(`typesafe-${limited.status}-burst`, { method: 'POST', url: SYS, body, note: `burst ${n} request song song` }, limited);
  }
}

/** Tìm trần context mặc định (không header Long-Context) bằng vài cỡ state; `long` → thêm header. */
async function limit(sizes: number[], long: boolean): Promise<void> {
  for (const chars of sizes) {
    const headers: Record<string, string> = long ? { 'TypeSafe-Danger-Zone-Long-Context': 'true' } : {};
    const r = await raw('POST', SYS, { model: 'jev-latest', state: text(chars), questions: Q }, { tag: `errors:limit${long ? ':long' : ''}`, headers });
    const usage = (r.body as { usage?: { input_tokens?: number } }).usage;
    console.log(`${long ? '[long] ' : ''}${chars} ký tự → ${r.status} ${r.ms} ms ${usage ? `input ${usage.input_tokens}` : JSON.stringify(r.body).slice(0, 120)}`);
    if (long && r.status === 200) recordFixture('typesafe-long-context-200', { method: 'POST', url: SYS, body: bodyNote(chars), note: 'header TypeSafe-Danger-Zone-Long-Context: true' }, r);
  }
}

/** Ký tự / token theo ngôn ngữ: ghép text tự nhiên của dataset (vi/ja/en), cắt 20 000 ký tự. */
async function ratio(): Promise<void> {
  const { loadDataset } = await import('./dataset.ts');
  for (const lang of ['en', 'vi', 'ja']) {
    const parts = loadDataset('review.same_finding')
      .filter((e) => e.lang === lang)
      .map((e) => JSON.stringify(e.state));
    const chars = 20_000;
    const state = parts.join('\n').repeat(Math.ceil(chars / parts.join('\n').length)).slice(0, chars);
    const r = await raw('POST', SYS, { model: 'jev-latest', state, questions: Q }, { tag: `errors:ratio:${lang}` });
    const u = (r.body as { usage?: { input_tokens?: number } }).usage?.input_tokens ?? 0;
    console.log(`${lang}: ${chars} ký tự → ${r.status}, input ${u} token → ${(chars / u).toFixed(2)} ký tự/token (gồm ~280 token câu hỏi)`);
  }
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === 'ratio') await ratio();
else if (cmd === 'limit') await limit((arg ?? '60000').split(',').map(Number), process.argv.includes('--long'));
else if (cmd === 'big413') await big413();
else if (cmd === 'state400k') await state400k();
else if (cmd === 'maxTokens') await maxTokens();
else if (cmd === 'burst') await burst(Number(arg ?? 40));
else console.log('Dùng: errors.ts <big413|state400k|maxTokens|burst N>');
console.log(`Tổng lần gọi đã dùng: ${callsUsed()}`);
