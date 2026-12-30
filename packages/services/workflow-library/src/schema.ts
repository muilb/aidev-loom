// Khoá khai được ở từng chỗ của workflow, đọc từ JSON Schema của màn soạn (F05 R4).
import { workflowJsonSchemas } from '@aidev/contracts';

type JsonSchema = Record<string, unknown>;
const propertiesOf = (s: unknown): JsonSchema => (s as { properties?: JsonSchema } | undefined)?.properties ?? {};

/** Khoá khai được ở `path` (cả file, một bước, `with` của một bước); chỗ khác → null. */
export function knownKeys(path: readonly (string | number)[], uses: string | undefined): string[] | null {
  const { schema, steps } = workflowJsonSchemas();
  if (path.length === 0) return Object.keys(propertiesOf(schema));
  if (path[0] !== 'steps' || path.length === 1) return null;
  if (path.length === 2) return Object.keys(propertiesOf((propertiesOf(schema)['steps'] as { items?: unknown }).items));
  return path.length === 3 && path[2] === 'with' && uses !== undefined && Object.hasOwn(steps, uses) ? Object.keys(propertiesOf(steps[uses])) : null;
}
