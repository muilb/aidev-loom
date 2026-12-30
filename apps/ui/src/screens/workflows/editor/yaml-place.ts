// Con trỏ đang ở chỗ nào của YAML đang gõ (F05 R4; T-05-29), để biết gợi ý khoá hay giá trị nào. Đọc theo thụt dòng nên chạy được cả khi
// file đang gõ dở; không kết luận đúng sai, việc đó của engine. Chỗ không chắc (chú thích, khối `|`, trong ngoặc kép) → null.
import type { CompletionPlace } from '../../../components/editor/index.tsx';

export interface YamlPlace {
  /** Object hay danh sách chứa chữ đang gõ; với `value` là đường tới chính giá trị đó. */
  path: (string | number)[];
  /** `item`: phần tử của danh sách, có thể là giá trị hoặc khoá đầu của một object. */
  kind: 'key' | 'value' | 'item';
  /** Khoá đã có ở cùng object. */
  siblings: ReadonlySet<string>;
  /** `uses` của bước chứa con trỏ. */
  uses: string | undefined;
}

interface Token {
  line: number;
  col: number;
  /** null = dấu `-`. */
  key: string | null;
  value: string;
}

const KEY = /^(?:"([^"]*)"|'([^']*)'|([\w.-]+))[ \t]*:(?=[ \t]|$)[ \t]*/;
const BLOCK_TEXT = /^[|>][-+\d]*[ \t]*(?:#.*)?$/;
const bare = (raw: string) => raw.replace(/[ \t]+#.*$/, '').trim().replace(/^(["'])(.*)\1$/, '$2');

/** Các dấu `-` và khoá đầu dòng; `rest` là phần sau chúng, `col` là cột của nó. */
function readLine(text: string, line: number): { tokens: Token[]; rest: string; col: number } {
  const tokens: Token[] = [];
  let col = /^ */.exec(text)?.[0].length ?? 0;
  let rest = text.slice(col);
  if (rest.startsWith('#')) return { tokens, rest: '', col };
  for (let dash = /^-(?:[ \t]+|$)/.exec(rest); dash; dash = /^-(?:[ \t]+|$)/.exec(rest)) {
    tokens.push({ line, col, key: null, value: '' });
    col += dash[0].length;
    rest = rest.slice(dash[0].length);
  }
  const m = KEY.exec(rest);
  if (!m) return { tokens, rest, col };
  const value = rest.slice(m[0].length);
  tokens.push({ line, col, key: m[1] ?? m[2] ?? m[3] ?? '', value });
  return { tokens, rest: value, col };
}

interface Frame {
  path: (string | number)[];
  map: Map<string, string> | null;
  key: string | null;
  index: number;
  word: string;
}

/** Phần `{ … }` / `[ … ]` đang mở ở cuối `text`; null = đang trong ngoặc kép hoặc đã đóng hết. */
function openFlow(text: string, path: (string | number)[]): Frame[] | null {
  const frames: Frame[] = [];
  let top: Frame | undefined;
  const here = () => (top === undefined ? path : [...top.path, top.map ? (top.key ?? '') : top.index]);
  const end = () => {
    if (top?.map && top.key !== null) top.map.set(top.key, bare(top.word));
    else if (top?.map && bare(top.word) !== '') top.map.set(bare(top.word), '');
  };
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i);
    if (/["']/.test(c) && (top?.word ?? '').trim() === '') {
      const close = text.indexOf(c, i + 1);
      if (close < 0) return null;
      if (top) top.word += text.slice(i, close + 1);
      i = close;
    } else if (c === '{' || c === '[') {
      top = { path: here(), map: c === '{' ? new Map() : null, key: null, index: 0, word: '' };
      frames.push(top);
    } else if (c === '}' || c === ']') {
      frames.pop();
      top = frames.at(-1);
      if (!top) return null;
    } else if (top && c === ',') {
      end();
      Object.assign(top, { key: null, index: top.index + 1, word: '' });
    } else if (top?.map && top.key === null && c === ':' && /[ \t]|^$/.test(text.charAt(i + 1))) {
      top.key = bare(top.word);
      top.word = '';
    } else if (top) top.word += c;
  }
  return frames;
}

/** Từ một chỗ đi ngược lên: đường dẫn tới object chứa nó, các dấu `-` và khoá trên đường, khoá cùng cấp đứng trước. */
function climb(tokens: readonly Token[], start: { col: number; dash: boolean }) {
  const path: (string | number)[] = [];
  const chain: Token[] = [];
  const siblings: string[] = [];
  let at = start;
  let index = 0;
  for (const t of [...tokens].reverse()) {
    const dash = t.key === null;
    if (t.col === at.col && dash === at.dash) {
      if (dash) index++;
      else if (chain.length === 0) siblings.push(t.key ?? '');
    } else if (t.col < at.col || (at.dash && !dash && t.col === at.col)) {
      if (at.dash) path.unshift(index);
      if (!dash) path.unshift(t.key ?? '');
      chain.push(t);
      at = { col: t.col, dash };
      index = 0;
    }
  }
  return { path, chain, siblings };
}

/** `uses` của bước mở đầu bằng dấu `-` ở `dash`, viết trước hay sau con trỏ đều được. */
function usesOf(tokens: readonly Token[], dash: Token): string | undefined {
  const from = tokens.indexOf(dash) + 1;
  const col = tokens[from]?.col;
  for (const t of tokens.slice(from)) {
    if (t.col <= dash.col) return undefined;
    if (t.key === 'uses' && t.col === col) return bare(t.value);
  }
  return undefined;
}

export function yamlPlace({ text, from }: CompletionPlace): YamlPlace | null {
  const lines = text.split('\n');
  const n = text.slice(0, from).split('\n').length - 1;
  const prefix = text.slice(text.lastIndexOf('\n', from - 1) + 1, from);
  // Ngay sau dấu `:` mà chưa có dấu cách thì chưa phải giá trị của YAML.
  if (/^\s*#|[ \t]#|:$/.test(prefix)) return null;
  const all = lines.flatMap((l, i) => (i === n ? readLine(prefix, i).tokens : readLine(l, i).tokens));
  const here = readLine(prefix, n);
  const own = here.tokens.at(-1);
  const before = all.filter((t) => t.line < n || (t.line === n && t !== all.findLast((x) => x.line === n)));
  // Trên một khoá: đi lên từ chính khoá đó. Chưa có khoá: đi lên từ chỗ sẽ viết khoá.
  const base = own?.key != null ? { col: own.col, dash: false } : { col: here.col, dash: false };
  const { path, chain, siblings } = climb(own?.key != null ? before : all.filter((t) => t.line <= n), base);
  if (chain.some((t) => BLOCK_TEXT.test(t.value))) return null;
  const step = chain.at(-2);
  const uses = path[0] === 'steps' && step?.key === null ? usesOf(all, step) : undefined;
  const at = own?.key != null ? [...path, own.key] : path;

  if (/^[{["']/.test(here.rest)) {
    const frames = openFlow(here.rest, at);
    const top = frames?.at(-1);
    if (!frames || !top || top.word.trim() !== '') return null;
    const stepFrame = frames.find((f) => f.path.length === 2 && f.path[0] === 'steps');
    const inner = { siblings: new Set(top.map?.keys()), uses: stepFrame?.map?.get('uses') ?? uses };
    if (top.map === null) return { path: [...top.path, top.index], kind: 'item', ...inner };
    return top.key === null ? { path: top.path, kind: 'key', ...inner } : { path: [...top.path, top.key], kind: 'value', ...inner };
  }
  if (here.rest !== '') return null;
  if (own?.key != null) return { path: at, kind: 'value', siblings: new Set(), uses };
  // Khoá cùng cấp viết ở dưới con trỏ.
  for (const t of all.filter((x) => x.line > n)) {
    if (t.col < here.col) break;
    if (t.col === here.col && t.key !== null) siblings.push(t.key);
  }
  return { path, kind: own === undefined ? 'key' : 'item', siblings: new Set(siblings), uses };
}
