/**
 * 工具参数校验：只实现 DSH 工具 schema 支持的 JSON Schema 子集
 * （type / required / properties / additionalProperties / items / enum / const / oneOf），
 * 与 dsh-tools 的 validateJsonSchemaValue 语义一致；tools.test.js 用真实实现做等价对照。
 */
export class ArgsError extends Error {
  constructor(violations) {
    super(`invalid arguments: ${violations.join('; ')}`);
    this.name = 'ToolArgsError';
  }
}

/** 返回违反项列表；空数组表示合法。 */
export function validateArgs(schema, value, path = '') {
  const violations = [];
  check(schema, value, path, violations);
  return violations;
}

function check(node, value, path, out) {
  const at = path || 'arguments';
  if (node.oneOf) {
    const matched = node.oneOf.filter(branch => validateArgs(branch, value, path).length === 0).length;
    if (matched !== 1) out.push(`${at} must match exactly one of ${node.oneOf.length} schemas`);
    return;
  }
  if (node.type !== undefined && !hasType(node.type, value)) { out.push(`${at} must be of type ${node.type}`); return; }
  if (node.enum && !node.enum.includes(value)) { out.push(`${at} must be one of ${node.enum.join(', ')}`); return; }
  if (node.const !== undefined && node.const !== value) { out.push(`${at} must be ${JSON.stringify(node.const)}`); return; }
  if (node.type === 'array' && node.items) value.forEach((item, index) => check(node.items, item, `${path}[${index}]`, out));
  if (node.type === 'object') {
    for (const key of node.required ?? []) if (!Object.hasOwn(value, key)) out.push(`${at} is missing required property "${key}"`);
    for (const [key, sub] of Object.entries(node.properties ?? {})) {
      if (Object.hasOwn(value, key)) check(sub, value[key], path ? `${path}.${key}` : key, out);
    }
    if (node.additionalProperties === false) {
      for (const key of Object.keys(value)) if (!(key in (node.properties ?? {}))) out.push(`${at} has unexpected property "${key}"`);
    }
  }
}

function hasType(type, value) {
  switch (type) {
    case 'string': return typeof value === 'string';
    case 'integer': return Number.isInteger(value);
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'boolean': return typeof value === 'boolean';
    case 'null': return value === null;
    case 'array': return Array.isArray(value);
    case 'object': return typeof value === 'object' && value !== null && !Array.isArray(value);
    default: return true;
  }
}
