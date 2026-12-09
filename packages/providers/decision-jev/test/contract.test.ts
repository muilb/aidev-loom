import { describeDecisionProviderContract } from '@aidev/decision-testkit';
import { jevHarness } from './replay.ts';

describeDecisionProviderContract('decision-jev (fixture HTTP thật, profile typesafe)', jevHarness);
