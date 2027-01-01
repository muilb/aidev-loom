// T-17-02, INV-23: danh sách đầy đủ mọi trường app gửi tới trạm. Thêm trường vào schema mà không thêm vào đây thì test đỏ: chỉ thêm
// khi F17 §6 cho phép gửi trường đó.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { BoardSnapshotSchema, CardLogSchema, JoinInputSchema, SprintNotesSchema, STATION_COMMANDS, STATION_NOTE_COMMANDS, StationChangeSchema, StationNoteLogSchema, StationNoteRequestSchema, StationRequestSchema } from '../../src/index.ts';

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null;

/** Mọi đường dẫn trường của một schema, và các object chưa kín (`additionalProperties` khác `false`). */
function walk(node: unknown, path: string, fields: Set<string>, open: string[]): void {
  if (Array.isArray(node)) return node.forEach((n) => walk(n, path, fields, open));
  if (!isObject(node)) return;
  if (node['type'] === 'object' && node['additionalProperties'] !== false) open.push(path);
  for (const [key, value] of Object.entries(isObject(node['properties']) ? node['properties'] : {})) {
    const at = path === '' ? key : `${path}.${key}`;
    fields.add(at);
    walk(value, at, fields, open);
  }
  for (const key of ['items', 'anyOf', 'oneOf', 'allOf']) walk(node[key], path, fields, open);
}
function scan(schema: z.ZodType): { fields: string[]; open: string[] } {
  const fields = new Set<string>();
  const open: string[] = [];
  walk(z.toJSONSchema(schema, { io: 'input', reused: 'inline' }), '', fields, open);
  return { fields: [...fields].sort(), open };
}

const DRAFT = ['assigneeId', 'criteria', 'mode', 'request', 'size', 'title', 'workflow'].map((f) => `draft.${f}`);
const SPRINT = ['endsOn', 'goal', 'name', 'startsOn'];
const PROGRESS = ['branch', 'checks', 'commit', 'step', 'waitingApproval'];

const SENT: Record<keyof typeof STATION_COMMANDS, string[]> = {
  'project.create': ['key', 'name', 'repoUrl'],
  'card.create': ['projectId', 'draft', ...DRAFT],
  'card.update': ['cardId', 'expectedRev', 'suggested', 'draft', ...DRAFT],
  'card.order': ['cardId', 'afterId'],
  'card.comment': ['cardId', 'text'],
  'card.move': ['cardId', 'expectedRev', 'to'],
  'card.claim': ['cardId', 'expectedRev'],
  'card.progress': ['cardId', 'claimToken', 'blocked', ...PROGRESS],
  'card.submit': ['cardId', 'claimToken', 'branch', 'commit', 'checks', 'prUrl'],
  'card.release': ['cardId', 'claimToken', 'expectedRev', 'reason'],
  'card.review': ['cardId', 'expectedRev', 'rework'],
  'sprint.open': ['projectId', 'sprint', ...SPRINT.map((f) => `sprint.${f}`)],
  'sprint.close': ['sprintId', 'toBacklog', 'toNext', 'next', ...SPRINT.map((f) => `next.${f}`)],
};

const CONTENT = ['content', ...['next', 'outcome', 'paths', 'tags', 'title', 'what', 'why'].map((f) => `content.${f}`)];
const SENT_NOTES: Record<keyof typeof STATION_NOTE_COMMANDS, string[]> = {
  'note.add': ['noteId', 'sprintId', 'cardId', 'origin', 'commit', 'prUrl', 'stop', 'stop.stepId', 'stop.reason', 'stop.loops', ...CONTENT],
  'note.save': ['noteId', 'expectedRev', 'lesson', 'lesson.id', 'lesson.type', 'lesson.summary', 'lesson.source', 'lesson.target', 'lesson.target.action', 'lesson.target.id', ...CONTENT],
  'note.want': ['noteId', 'want'],
  'notes.decide': ['sprintId', 'chosen', 'chosen.noteId', 'chosen.rev', 'chosen.merged', 'chosen.merged.noteId', 'chosen.merged.rev', 'dropped', 'dropped.noteId', 'dropped.rev'],
  'lessons.begin': ['noteIds'],
  'lessons.end': ['noteIds', 'prUrl'],
};

describe('INV-23: trường app gửi tới trạm', () => {
  it.each(Object.entries(STATION_COMMANDS))('%s chỉ có các trường đã khai báo, mọi object đều kín', (name, schema) => {
    expect(scan(schema)).toEqual({ fields: [...SENT[name as keyof typeof SENT]].sort(), open: [] });
  });

  it.each(Object.entries(STATION_NOTE_COMMANDS))('ghi nhớ: %s chỉ có các trường đã khai báo, không có mã session hay finding (F15 R37)', (name, schema) => {
    expect(scan(schema)).toEqual({ fields: [...SENT_NOTES[name as keyof typeof SENT_NOTES]].sort(), open: [] });
  });

  it('tham gia trạm chỉ gửi mã mời và tên máy; vỏ lệnh chỉ có ba trường', () => {
    expect(scan(JoinInputSchema)).toEqual({ fields: ['code', 'deviceName'], open: [] });
    expect(scan(StationNoteRequestSchema)).toEqual({ fields: ['commandId', 'input', 'name'], open: [] });
    expect(scan(StationRequestSchema)).toEqual({ fields: ['commandId', 'input', 'name'], open: [] });
  });
});

it('INV-24: mã giữ và khoá máy không có trong dữ liệu mọi máy cùng đọc', () => {
  const read = [BoardSnapshotSchema, StationChangeSchema, CardLogSchema, SprintNotesSchema, StationNoteLogSchema].flatMap((s) => scan(s).fields);
  expect(read).toContain('cards.claim.deviceId');
  expect(read.filter((f) => /token|key$/i.test(f))).toEqual(['project.key']);
});
