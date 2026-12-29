// Nối cổng của engine vào `service-board` (F17, plan §3): cài đặt trạm và khoá máy do main cất.
import { DEFAULT_BOARD_SETTINGS } from '@aidev/contracts';
import type { HandlerRegistrar } from '@aidev/kernel';
import { registerBoardHandlers } from '@aidev/service-board';
import { createProjectStore } from '@aidev/service-project';
import { createSettingsStore } from '@aidev/service-settings';
import type { StationKeyPort } from './station-key.ts';

export function boardRegistrar(key: StationKeyPort, onEdited: (listener: () => void) => void, onClose: ((stop: () => void) => void) | undefined): HandlerRegistrar {
  return (r) => {
    const settings = createSettingsStore(r.services);
    const projects = createProjectStore(r.services.db);
    const stop = registerBoardHandlers(r, {
      key, settings: { get: () => settings.get().board ?? DEFAULT_BOARD_SETTINGS, write: (patch) => settings.writeBoard(patch), onEdited },
      projects: {
        link: (id, stationProjectId) => projects.linkStation(id, stationProjectId),
        get(id) {
          const p = projects.getActive(id);
          return p && { remote: p.meta.remote, linkedId: p.meta.settings.board?.stationProjectId ?? null };
        },
      },
    });
    onClose?.(stop);
  };
}
