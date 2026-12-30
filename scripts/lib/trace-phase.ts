// Phân tích "Theo phase" cho trace-check strict theo phase — 03 §2.
// - Nguồn AC: dòng `**Theo phase** (…): Phase 1: AC …; một phần AC … (…). Phase 2: …` ở §7 của feature spec;
//   riêng F06 lấy khối `**Theo phase:**` ở §4 (mỗi gạch đầu dòng `- Phase N (…): … AC …`).
// - Feature không có dòng "Theo phase" mà đầu spec ghi đúng một phase (`Phase: 2`: F08, F09, F10) → mọi AC thuộc phase đó.
// - Dòng "Theo phase" hoặc đầu spec không phân tích được, hay đầu spec ghi nhiều phase mà thiếu dòng "Theo phase"
//   → PhaseParseError (FAIL rõ ràng, không im lặng bỏ qua).

export class PhaseParseError extends Error {}

/** AC theo phase: phase → số AC (2 chữ số). `partial` là AC "một phần" — vẫn phải có ≥ 1 test. */
export interface PhaseAcs {
  full: Map<number, Set<string>>;
  partial: Map<number, Set<string>>;
}

/**
 * INV áp dụng theo phase — sao từ 03 §2 ("INV áp dụng theo phase: Phase 1 = INV-01…05, INV-09 (chỉ budget chat),
 * INV-10…13. Phase 2 = INV-01…21. Phase 3 = thêm INV-22…24. Phase sau ghi thêm vào đây khi duyệt kế hoạch phase"). Đổi 03 §2 thì sửa bảng này cùng lúc.
 */
export const PHASE_INVS: Record<number, readonly string[]> = {
  1: ['INV-01', 'INV-02', 'INV-03', 'INV-04', 'INV-05', 'INV-09', 'INV-10', 'INV-11', 'INV-12', 'INV-13'],
  2: [
    'INV-01', 'INV-02', 'INV-03', 'INV-04', 'INV-05', 'INV-06', 'INV-07', 'INV-08', 'INV-09', 'INV-10', 'INV-11',
    'INV-12', 'INV-13', 'INV-14', 'INV-15', 'INV-16', 'INV-17', 'INV-18', 'INV-19', 'INV-20', 'INV-21',
  ],
  3: ['INV-22', 'INV-23', 'INV-24'],
};

export function invsForPhase(phase: number): string[] {
  const out = new Set<string>();
  for (const [p, invs] of Object.entries(PHASE_INVS)) if (Number(p) <= phase) for (const i of invs) out.add(i);
  return [...out].sort();
}

// Tách theo dấu phân cách ở độ sâu ngoặc 0.
function splitTop(text: string, sep: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of text) {
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === sep && depth === 0) {
      parts.push(cur);
      cur = '';
    } else cur += ch;
  }
  parts.push(cur);
  return parts;
}

// Cắt tại dấu chấm kết câu đầu tiên ở độ sâu 0 ("… 16. Ở Phase 1, …" → "… 16").
function firstSentence(text: string): string {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === '.' && depth === 0 && (i + 1 === text.length || /\s/.test(text[i + 1] as string))) return text.slice(0, i);
  }
  return text;
}

/** "01, 04–08, 07 (đủ)" → ['01','04',…,'08','07']. */
export function parseAcList(list: string, where: string): string[] {
  const out: string[] = [];
  for (const raw of splitTop(list, ',')) {
    const item = raw.trim();
    const m = /^(\d{2})(?:\s*[–-]\s*(\d{2}))?(?:\s*\([^)]*\))?$/.exec(item);
    if (!m) throw new PhaseParseError(`${where}: không hiểu mục AC "${item}"`);
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    if (b < a) throw new PhaseParseError(`${where}: khoảng AC ngược "${item}"`);
    for (let n = a; n <= b; n++) out.push(String(n).padStart(2, '0'));
  }
  return out;
}

/** Thân của một phase: "AC 01–05, 08; một phần AC 07 (…)" (phần sau dấu chấm kết câu bị bỏ). */
export function parsePhaseBody(body: string, where: string): { full: string[]; partial: string[] } {
  const full: string[] = [];
  const partial: string[] = [];
  for (const raw of splitTop(firstSentence(body), ';')) {
    const part = raw.trim();
    if (!part) continue;
    const m = /^(một phần\s+)?AC\s+(.+)$/.exec(part);
    if (!m) throw new PhaseParseError(`${where}: không hiểu "${part}" (cần "AC …" hoặc "một phần AC …")`);
    (m[1] ? partial : full).push(...parseAcList(m[2] as string, where));
  }
  return { full, partial };
}

const PHASE_HEAD = /Phase (\d+)(?:\s*[–-]\s*(\d+))?(?:\s*\([^)]*\))?:/g;

function add(map: Map<number, Set<string>>, phase: number, acs: string[]): void {
  const s = map.get(phase) ?? new Set<string>();
  for (const a of acs) s.add(a);
  map.set(phase, s);
}

/**
 * Dòng §7: "Phase 1: AC …; một phần AC … (…). Phase 2–3: AC …". "Phase a–b" xếp vào phase b
 * (AC phải đủ khi xong phase b). Không có đầu mục "Phase N:" nào → lỗi.
 */
export function parseSection7Line(line: string, where: string): PhaseAcs {
  const r: PhaseAcs = { full: new Map(), partial: new Map() };
  const heads = [...line.matchAll(PHASE_HEAD)];
  if (!heads.length) throw new PhaseParseError(`${where}: dòng "Theo phase" không có đầu mục "Phase N:"`);
  heads.forEach((h, i) => {
    const phase = Number(h[2] ?? h[1]);
    const body = line.slice((h.index ?? 0) + h[0].length, heads[i + 1]?.index ?? line.length);
    const { full, partial } = parsePhaseBody(body, `${where} Phase ${h[1]}${h[2] ? `–${h[2]}` : ''}`);
    if (!full.length && !partial.length) throw new PhaseParseError(`${where}: Phase ${phase} không có AC`);
    add(r.full, phase, full);
    add(r.partial, phase, partial);
  });
  return r;
}

/** Khối §4 của F06: "- Phase 1 (…): registry, …, R17. AC 01, 04–08, …" — lấy câu "AC …" cuối gạch đầu dòng. */
export function parseSection4Block(lines: string[], where: string): PhaseAcs {
  const r: PhaseAcs = { full: new Map(), partial: new Map() };
  for (const line of lines) {
    const h = /^-\s*Phase (\d+)(?:\s*[–-]\s*(\d+))?(?:\s*\([^)]*\))?:(.*)$/.exec(line.trim());
    if (!h) continue;
    const at = (h[3] as string).search(/(?:^|[.;]\s+)AC \d/);
    if (at < 0) throw new PhaseParseError(`${where}: Phase ${h[1]} trong §4 không có danh sách "AC …"`);
    const body = (h[3] as string).slice(at).replace(/^[.;]\s+/, '').trim();
    const { full, partial } = parsePhaseBody(body.replace(/\.\s*$/, ''), `${where} Phase ${h[1]}`);
    const phase = Number(h[2] ?? h[1]);
    add(r.full, phase, full);
    add(r.partial, phase, partial);
  }
  if (!r.full.size && !r.partial.size) throw new PhaseParseError(`${where}: khối "Theo phase" §4 không có gạch đầu dòng "- Phase N: …"`);
  return r;
}

/**
 * Lấy "Theo phase" của một feature spec. `null` = feature không có dòng "Theo phase" (xem `singlePhaseOf`).
 * F06 (03 §2): khối `**Theo phase:**` ở §4; feature khác: dòng `**Theo phase** (…):` (§7).
 */
export function parseFeaturePhases(feature: string, text: string): PhaseAcs | null {
  const where = `${feature} "Theo phase"`;
  if (feature === 'F06') {
    const lines = text.split(/\r?\n/);
    const start = lines.findIndex((l) => l.trim() === '**Theo phase:**');
    if (start < 0) return null;
    const block: string[] = [];
    for (const l of lines.slice(start + 1)) {
      if (!l.trim().startsWith('-')) break;
      block.push(l);
    }
    return parseSection4Block(block, `${where} §4`);
  }
  const found = text.split(/\r?\n/).filter((l) => l.startsWith('**Theo phase** ('));
  if (!found.length) return null;
  if (found.length > 1) throw new PhaseParseError(`${where}: có ${found.length} dòng "**Theo phase** (" — chỉ được một`);
  const line = found[0] as string;
  const colon = line.indexOf('):');
  if (colon < 0) throw new PhaseParseError(`${where}: thiếu "):" sau "**Theo phase** ("`);
  return parseSection7Line(line.slice(colon + 2), `${where} §7`);
}

/**
 * Các phase ghi ở đầu spec: trường `Phase:` của dòng `Trạng thái: …   Phase: 1 (chat), 2 (đầy đủ) — …   Liên quan: …`
 * (các trường cách nhau ≥ 2 dấu cách). Phase nhắc trong ngoặc cũng tính: `1 (R10: phase 3)` → [1, 3].
 */
export function parseHeaderPhases(feature: string, text: string): number[] {
  const where = `${feature} đầu spec`;
  const header = text.split(/\r?\n/).find((l) => l.startsWith('Trạng thái:'));
  if (header === undefined) throw new PhaseParseError(`${where}: không có dòng "Trạng thái: …   Phase: …"`);
  const fields = header.split(/\s{2,}/).filter((f) => f.startsWith('Phase:'));
  if (fields.length !== 1) throw new PhaseParseError(`${where}: cần đúng một trường "Phase:" (thấy ${fields.length})`);
  const value = (fields[0] as string).slice('Phase:'.length).trim();
  const out = new Set<number>();
  for (const raw of splitTop(splitTop(value, '—')[0] as string, ',')) {
    const m = /^(\d+)(?:\s*[–-]\s*(\d+))?(?:\s*\((.*)\))?$/.exec(raw.trim());
    if (!m) throw new PhaseParseError(`${where}: không hiểu "Phase: ${value}"`);
    out.add(Number(m[1]));
    if (m[2]) out.add(Number(m[2]));
    for (const n of (m[3] ?? '').matchAll(/phase\s+(\d+)/gi)) out.add(Number(n[1]));
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * Phase duy nhất của feature không có dòng "Theo phase" (03 §2): mọi AC của feature thuộc phase này. Ném PhaseParseError
 * khi đầu spec không đọc được, ghi nhiều phase, hoặc spec có "Theo phase" nhưng sai dạng nên `parseFeaturePhases` không nhận.
 */
export function singlePhaseOf(feature: string, text: string): number {
  if (/^\s*\**Theo phase\b/m.test(text)) {
    const need = feature === 'F06' ? 'khối "**Theo phase:**" ở §4' : 'dòng "**Theo phase** (…): Phase N: AC …" ở §7';
    throw new PhaseParseError(`${feature}: có "Theo phase" nhưng thiếu ${need}`);
  }
  const phases = parseHeaderPhases(feature, text);
  if (phases.length !== 1) {
    throw new PhaseParseError(`${feature}: đầu spec ghi nhiều phase (${phases.join(', ')}) mà thiếu dòng "Theo phase" (03 §2)`);
  }
  return phases[0] as number;
}

/** Tập AC (ID đầy đủ) của các phase ≤ `phase`. */
export function acsUpToPhase(feature: string, p: PhaseAcs, phase: number): string[] {
  const nn = feature.slice(1);
  const out = new Set<string>();
  for (const map of [p.full, p.partial]) {
    for (const [ph, acs] of map) if (ph <= phase) for (const a of acs) out.add(`AC-${nn}-${a}`);
  }
  return [...out].sort();
}
