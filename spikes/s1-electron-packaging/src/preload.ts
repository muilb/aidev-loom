// Preload duy nhất, API tối thiểu (01 §6.4). Bundle CJS vì renderer sandboxed không nạp được preload ESM.
import { contextBridge, ipcRenderer } from 'electron';
import type { SpikeApi } from './protocol.ts';

const api: SpikeApi = {
  ping: () => ipcRenderer.invoke('spike:ping') as Promise<string>,
  status: () => ipcRenderer.invoke('spike:status') as ReturnType<SpikeApi['status']>,
};

contextBridge.exposeInMainWorld('aidevSpike', api);
