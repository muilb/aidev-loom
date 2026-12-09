/** @aidev/provider-fake — Agent giả theo kịch bản + record/replay transcript. */
export const PACKAGE_NAME = '@aidev/provider-fake';
export { createFakeProvider, FAKE_MODELS, FAKE_PROFILE_TOOLS, fakeManifest, scriptFromTranscript } from './fake.ts';
export type { FakeProvider, FakeProviderOptions, FakeScript, FakeStep } from './fake.ts';
