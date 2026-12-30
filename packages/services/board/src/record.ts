// Ghi event audit `board_station_changed` (F13 R1) cùng transaction với thay đổi (INV-03).
import type { DomainEventPayloads, EventActor } from '@aidev/contracts';
import type { BoardServices } from './ports.ts';

export const stationRecorder = (events: BoardServices['events']) =>
  (payload: DomainEventPayloads['board_station_changed'], write: () => void, actor: EventActor = 'user'): void =>
    events.transact((emit) => {
      write();
      emit({ type: 'board_station_changed', actor, payload });
    });
