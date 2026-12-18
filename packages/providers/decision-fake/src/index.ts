/** @aidev/decision-fake — Decision provider giả theo kịch bản + mock mạng dùng chung cho test. */
export const PACKAGE_NAME = '@aidev/decision-fake';
export { createFakeDecisionProvider, FAKE_MANIFEST, FakeDecisionProvider, fakeError, MAX_ERROR_MESSAGE } from './fake.ts';
export type { FakeAnswerSpec, FakeDecisionOptions, FakeStep } from './fake.ts';
export { createNetworkMock, NetworkBlockedError } from './network.ts';
export type { NetworkAnswer, NetworkFetch, NetworkInit, NetworkMock, NetworkMockOptions, NetworkReply, NetworkRequest, NetworkResponse } from './network.ts';
