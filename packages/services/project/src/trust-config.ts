// Tin cậy project (F12 R2, R2b; INV-21): phép trích / so tập lệnh nằm ở `service-config` (ADR-014 §2, T-12-15);
// file này chỉ chuyển tiếp cho code cũ của `service-project`.
export {
  type ConfigGitPort, type ConfigReader, type ConfigSnapshot, type TrustReview, argvText, configRef, extractCommands, reviewOf, trustDiff,
} from '@aidev/service-config';
