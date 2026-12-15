import { describe, expect, it } from 'vitest';
import * as kernel from '../src/index.ts';

const REGISTRARS = [
  'registerSessionHandlers', 'registerSchedulerHandlers', 'registerRunnerHandlers', 'registerBudgetHandlers',
  'registerRecoverHandlers', 'registerGuardHandlers', 'registerChatHandlers',
] as const;

/** ADR-013: module đã dời sang `packages/services/*` — lõi không còn export chúng. */
const MOVED = [
  'registerChatViewHandlers', 'registerProjectHandlers', 'registerSettingsHandlers', 'registerAgentsHandlers',
  'registerDiagnosticsHandlers', 'registerTreeViewHandlers', 'registerWorkflowCatalogHandlers', 'createProjectService',
  'createSettingsStore', 'createWorkflowCatalog', 'resolveAgent', 'listChats',
] as const;

describe('@aidev/kernel', () => {
  it('exposes its package name', () => {
    expect(kernel.PACKAGE_NAME).toBe('@aidev/kernel');
  });

  it('README §5: mọi module lõi export register<Module>Handlers(router)', () => {
    for (const name of REGISTRARS) {
      expect(typeof kernel[name]).toBe('function');
      expect(kernel[name]).toHaveLength(1);
    }
    expect(typeof kernel.createEventLog).toBe('function');
    expect(typeof kernel.createEventBus).toBe('function');
  });

  it('ADR-013 §1: export hàm thuần cho package dịch vụ, không export module dịch vụ', () => {
    expect(typeof kernel.failInfo).toBe('function');
    expect(typeof kernel.listTurnFiles).toBe('function');
    const exported = kernel as Record<string, unknown>;
    for (const name of MOVED) expect(exported[name]).toBeUndefined();
    expect(exported['writeChatState']).toBeUndefined();
  });
});
