// Gợi ý khi gõ (F05 R4; T-05-29): khoá và giá trị đọc từ `workflow.schema`, vai trò từ `roles.list`. Không có danh sách nào chép tay ở đây.
import type { ApiOutput, RoleListItem } from '@aidev/contracts';
import type { CompletionPlace, Completions, EditorCompletion } from '../../../components/editor/index.tsx';
import { yamlPlace, type YamlPlace } from './yaml-place.ts';

type Schema = ApiOutput<'workflow.schema'>;
interface Node {
  properties?: Record<string, Node>;
  required?: string[];
  additionalProperties?: Node | boolean;
  items?: Node;
  anyOf?: Node[];
  oneOf?: Node[];
  enum?: unknown[];
  const?: unknown;
  type?: string;
}

/** Mọi nhánh của một chỗ nhận nhiều kiểu. */
const branches = (n: Node): Node[] => {
  const more = [...(n.anyOf ?? []), ...(n.oneOf ?? [])];
  return more.length === 0 ? [n] : more.flatMap(branches);
};
const child = (n: Node, key: string | number): Node[] => {
  if (typeof key === 'number') return n.items ? [n.items] : [];
  if (n.properties && Object.hasOwn(n.properties, key)) return [n.properties[key] as Node];
  return typeof n.additionalProperties === 'object' ? [n.additionalProperties] : [];
};

const isStep = (path: YamlPlace['path'], length: number) => path[0] === 'steps' && typeof path[1] === 'number' && path.length === length;

/** Schema của chỗ đang gõ. `with` của bước theo loại bước; chưa biết loại thì không gợi ý. */
function nodesAt({ schema, steps }: Schema, { path, uses }: YamlPlace): Node[] {
  const inWith = isStep(path.slice(0, 3), 3) && path[2] === 'with';
  if (inWith && (uses === undefined || !Object.hasOwn(steps, uses))) return [];
  const root = (inWith ? steps[uses ?? ''] : schema) as Node;
  return (inWith ? path.slice(3) : path).reduce<Node[]>((nodes, key) => nodes.flatMap(branches).flatMap((n) => child(n, key)), [root]).flatMap(branches);
}

const valuesOf = (n: Node): string[] => (n.const !== undefined ? [String(n.const)] : n.enum ? n.enum.map(String) : n.type === 'boolean' ? ['true', 'false'] : []);

function keysOf(nodes: readonly Node[], siblings: ReadonlySet<string>, required: string, colon: string): EditorCompletion[] {
  const keys = [...new Set(nodes.flatMap((n) => Object.keys(n.properties ?? {})))].filter((k) => !siblings.has(k));
  return keys.map((label) => ({ label, insert: label + colon, ...(nodes.every((n) => n.required?.includes(label)) ? { detail: required } : {}) }));
}

export interface CompletionSources {
  schema: Schema;
  roles: readonly Pick<RoleListItem, 'id' | 'base'>[];
  /** Chữ ghi cạnh khoá phải có. */
  required: string;
}

function suggest({ schema, roles, required }: CompletionSources, place: YamlPlace, at: CompletionPlace): EditorCompletion[] {
  const { path, kind } = place;
  if (kind === 'value' && isStep(path, 3) && path[2] === 'uses') return Object.keys(schema.steps).map((label) => ({ label }));
  if (kind === 'value' && isStep(path, 4) && path[2] === 'with' && path[3] === 'role') return roles.map(({ id, base }) => (id === base ? { label: id } : { label: id, detail: base }));
  const nodes = nodesAt(schema, place);
  const values = kind === 'key' ? [] : [...new Set(nodes.flatMap(valuesOf))].map((label) => ({ label }));
  if (kind === 'value') return values;
  // Đổi tên một khoá đang có thì dấu `:` đã ở đó.
  const colon = /^[\w.-]*[ \t]*:/.test(at.text.slice(at.pos)) ? '' : ': ';
  return [...values, ...keysOf(nodes, place.siblings, required, colon)];
}

export const completionsFrom =
  (sources: CompletionSources): Completions =>
  (at) => {
    const place = yamlPlace(at);
    return place === null ? [] : suggest(sources, place, at);
  };
