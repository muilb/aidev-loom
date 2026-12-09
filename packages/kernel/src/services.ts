// Hợp đồng giữa module kernel và engine-host (docs/plans/phase1 README §5): mỗi module xuất
// `register<Module>Handlers(router)`; engine-host tạo router (validate zod, envelope, gộp push) rồi gọi theo danh sách.
// File do N-a giữ; luồng khác cần thêm dịch vụ dùng chung → báo N-a.
import type { ApiName, ApiOutput, ApiParsedInput, Db, Topic, TopicEvent } from '@aidev/contracts';
import type { EventBus } from './events/bus.ts';
import type { EventLog } from './events/event-log.ts';

/** Dịch vụ dùng chung engine-host dựng một lần lúc khởi động. */
export interface KernelServices {
  db: Db;
  /** Ghi event miền: state + event một transaction (INV-03). */
  events: EventLog;
  /** Event đã commit; engine-host nghe để đẩy topic. */
  bus: EventBus;
  now(): number;
}

export interface HandlerContext {
  /** id của request (envelope), để log / tương quan. */
  requestId: string;
}

/** Handler nhận input ĐÃ parse bằng zod; output được engine-host parse lại trước khi gửi (validate hai đầu). */
export type ApiHandler<N extends ApiName> = (
  input: ApiParsedInput<N>,
  ctx: HandlerContext,
) => ApiOutput<N> | Promise<ApiOutput<N>>;

export interface KernelRouter {
  readonly services: KernelServices;
  /** Đăng ký handler cho một command / query của 02 §11; tên lạ hoặc đăng ký trùng → ném lỗi lúc khởi động. */
  handle<N extends ApiName>(name: N, handler: ApiHandler<N>): void;
  /** Đẩy event tới mọi client đã `subscribe` topic (engine-host gộp ≤ 10 lần/s, NFR-03). */
  publish<T extends Topic>(topic: T, events: readonly TopicEvent<T>[]): void;
}

export type HandlerRegistrar = (router: KernelRouter) => void;
