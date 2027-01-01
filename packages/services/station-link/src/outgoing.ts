// Chỗ duy nhất tạo nội dung gửi lên trạm (F17 R30, INV-23): che secret trong mọi chữ, rồi kiểm schema kín của `station-api.ts`.
// `StationClient` chỉ nhận kiểu tạo ở đây, nên nơi khác không gửi thẳng được.
import {
  ApiFailure, apiError, JoinInputSchema, redactSecrets, STATION_COMMANDS, STATION_NOTE_COMMANDS, type StationCommandInput, type StationCommandName,
  type StationNoteCommandInput, type StationNoteCommandName, zodFieldErrors,
} from '@aidev/contracts';

declare const made: unique symbol;
export interface OutgoingCommand {
  readonly name: StationCommandName;
  readonly input: unknown;
  readonly [made]: true;
}
export interface OutgoingNote {
  readonly name: StationNoteCommandName;
  readonly input: unknown;
  readonly [made]: true;
}
export interface OutgoingJoin {
  readonly code: string;
  readonly deviceName: string;
  readonly [made]: true;
}

const PRIVATE_KEY = /-----BEGIN [^\n]*PRIVATE KEY/;

function redactAll(value: unknown): unknown {
  if (typeof value === 'string') return redactSecrets(value);
  if (Array.isArray(value)) {
    // Khoá riêng dán vào "điều kiện xong" bị tách mỗi dòng một mục: phải ghép lại mới nhận ra phần giữa của khoá.
    const text = value.every((v) => typeof v === 'string') ? value.join('\n') : '';
    return PRIVATE_KEY.test(text) ? redactSecrets(text).split('\n') : value.map(redactAll);
  }
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactAll(v)]));
}

type Parsed<T> = { success: true; data: T } | { success: false; error: Parameters<typeof zodFieldErrors>[0] };
/** Che xong có thể dài hơn trần của trường: báo lại, không tự cắt chữ của người dùng. */
function checked<T>(r: Parsed<T>): T {
  if (r.success) return r.data;
  throw new ApiFailure(apiError('invalid_input', 'Nội dung không gửi lên trạm được', { fieldErrors: zodFieldErrors(r.error) }));
}

export function outgoing<N extends StationCommandName>(name: N, input: StationCommandInput<N>): OutgoingCommand {
  return { name, input: checked<unknown>(STATION_COMMANDS[name].safeParse(redactAll(input))) } as OutgoingCommand;
}

function stored(json: string): { name?: StationCommandName; input: never } {
  try {
    return Object(JSON.parse(json)) as { input: never };
  } catch {
    return {} as { input: never };
  }
}
/** `undefined` = dòng hỏng. */
export const storedName = (json: string): StationCommandName | undefined => stored(json).name;

/** Lệnh đã nằm trong hàng chờ, có thể do bản app trước ghi: kiểm lại từ đầu. */
export function storedCommand(json: string): OutgoingCommand {
  const { name, input } = stored(json);
  if (name === undefined || !Object.hasOwn(STATION_COMMANDS, name)) throw new ApiFailure(apiError('invalid_input', 'Không có lệnh này', { reason: 'unknown_command' }));
  return outgoing(name, input);
}

/** Lệnh về ghi nhớ (R50): cùng cách che và kiểm, khuôn kín ở `station-notes.ts`. */
export function outgoingNote<N extends StationNoteCommandName>(name: N, input: StationNoteCommandInput<N>): OutgoingNote {
  return { name, input: checked<unknown>(STATION_NOTE_COMMANDS[name].safeParse(redactAll(input))) } as OutgoingNote;
}

/** Mã mời là thứ duy nhất không qua bộ che: trạm cần đúng mã đó. */
export function outgoingJoin(code: string, deviceName: string): OutgoingJoin {
  return checked(JoinInputSchema.safeParse({ code, deviceName: redactSecrets(deviceName) })) as OutgoingJoin;
}
