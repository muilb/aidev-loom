// Cây session giả đúng schema `session.tree` (engine giả, dev + test).
import type { ProjectBrief, ProjectHealth, SessionNode, SessionTree } from '@aidev/contracts';
import { fakeId } from './transcript.ts';

const T0 = Date.UTC(2026, 11, 1, 9, 0, 0);

export function fakeNode(n: number, patch: Partial<SessionNode> = {}): SessionNode {
  return {
    id: fakeId(5000 + n),
    seq: n,
    title: `Session ${n}`,
    workflowId: 'feature',
    workflowTitle: 'Tính năng mới',
    state: 'succeeded',
    waitingFor: null,
    queueReason: null,
    resumable: false,
    childCount: 0,
    needsYouDescendant: false,
    pinned: false,
    archived: false,
    updatedAt: T0 + n * 1000,
    branch: null,
    prUrl: null,
    ...patch,
  };
}

export function fakeProject(n: number, name: string): ProjectBrief {
  return { id: fakeId(9000 + n), name, path: `C:\\src\\${name}` };
}

export const HEALTHY: ProjectHealth = { trustRequired: false, requiresUpdate: false, fetchStale: false, identityMissing: false, teamConfigDiffers: false };

export interface FakeTreeInput {
  chats?: number;
  loose?: SessionNode[];
  looseNext?: string | null;
  projects?: { project: ProjectBrief; roots: SessionNode[]; nextCursor?: string | null; health?: Partial<ProjectHealth> }[];
}

export function fakeTree({ chats = 0, loose = [], looseNext = null, projects = [] }: FakeTreeInput = {}): SessionTree {
  return {
    chats,
    loose: { roots: loose, nextCursor: looseNext },
    projects: projects.map((p) => ({ project: p.project, health: { ...HEALTHY, ...p.health }, roots: p.roots, nextCursor: p.nextCursor ?? null })),
  };
}
