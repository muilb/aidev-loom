import { describe, expect, it } from 'vitest';
import * as kernel from '../src/index.ts';

const REGISTRARS = [
  'registerSessionHandlers', 'registerSchedulerHandlers', 'registerRunnerHandlers', 'registerBudgetHandlers',
  'registerRecoverHandlers', 'registerGuardHandlers', 'registerChatViewHandlers', 'registerProjectHandlers',
  'registerSettingsHandlers', 'registerAgentsHandlers', 'registerDiagnosticsHandlers', 'registerTreeViewHandlers',
  'registerWorkflowCatalogHandlers',
] as const;

describe('@aidev/kernel', () => {
  it('exposes its package name', () => {
    expect(kernel.PACKAGE_NAME).toBe('@aidev/kernel');
  });

  it('README §5: mọi module Phase 1 đã export sẵn register<Module>Handlers(router)', () => {
    for (const name of REGISTRARS) {
      expect(typeof kernel[name]).toBe('function');
      expect(kernel[name]).toHaveLength(1);
    }
    expect(typeof kernel.createEventLog).toBe('function');
    expect(typeof kernel.createEventBus).toBe('function');
  });
});
