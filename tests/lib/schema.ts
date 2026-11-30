// Minimal JSON Schema (draft 2020-12 subset) validator, so contract tests need no dependency.
// An unsupported assertion keyword is reported as an error instead of being ignored.
type Schema = any;

const KNOWN = new Set([
  // annotations
  '$schema', '$id', '$comment', 'title', 'description', 'default', 'examples', '$defs', 'definitions',
  'format', 'deprecated', 'readOnly', 'writeOnly',
  // assertions implemented below
  '$ref', 'type', 'enum', 'const', 'required', 'properties', 'additionalProperties', 'items',
  'prefixItems', 'minItems', 'maxItems', 'uniqueItems', 'minLength', 'maxLength', 'pattern', 'minimum',
  'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'anyOf', 'oneOf', 'allOf', 'not',
  'patternProperties', 'minProperties', 'if', 'then', 'else', 'propertyNames',
]);

function typeOf(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return Number.isInteger(v) ? 'integer' : typeof v;
}

/** `externals` maps a file name used in `$ref` (e.g. "common.schema.json") to its parsed schema. */
export function validate(schema: Schema, value: any, root: Schema = schema, path = '$',
  externals: Record<string, Schema> = {}): string[] {
  if (schema === true) return [];
  if (schema === false) return [`${path}: not allowed`];
  const errors: string[] = [];
  const sub1 = (s: Schema, v: any, p: string, r: Schema = root): string[] => validate(s, v, r, p, externals);
  const passes = (s: Schema): boolean => sub1(s, value, path).length === 0;
  for (const key of Object.keys(schema)) {
    if (!KNOWN.has(key)) errors.push(`${path}: unsupported keyword ${key}`);
  }
  if (schema.$ref) {
    const ref = String(schema.$ref);
    const [file = '', pointer = ''] = ref.split('#');
    const base: Schema = file === '' ? root : externals[file.split('/').pop() as string];
    let target: any = base;
    for (const part of pointer.split('/').filter(Boolean)) target = target?.[part];
    if (target === undefined) return [`${path}: unresolved $ref ${ref}`];
    errors.push(...sub1(target, value, path, base));
  }
  const actual = typeOf(value);
  if (schema.type) {
    const types: string[] = [schema.type].flat();
    if (!types.includes(actual) && !(actual === 'integer' && types.includes('number'))) {
      return [...errors, `${path}: type ${actual}, expected ${types.join('|')}`];
    }
  }
  if (schema.enum && !schema.enum.some((e: unknown) => JSON.stringify(e) === JSON.stringify(value))) {
    errors.push(`${path}: ${JSON.stringify(value)} not in enum`);
  }
  if ('const' in schema && JSON.stringify(schema.const) !== JSON.stringify(value)) errors.push(`${path}: const`);
  const bound = (key: string, bad: boolean): void => {
    if (schema[key] !== undefined && bad) errors.push(`${path}: ${key}`);
  };
  if (typeof value === 'string') {
    bound('minLength', [...value].length < schema.minLength);
    bound('maxLength', [...value].length > schema.maxLength);
    bound('pattern', schema.pattern !== undefined && !new RegExp(schema.pattern, 'u').test(value));
  }
  if (typeof value === 'number') {
    bound('minimum', value < schema.minimum);
    bound('maximum', value > schema.maximum);
    bound('exclusiveMinimum', value <= schema.exclusiveMinimum);
    bound('exclusiveMaximum', value >= schema.exclusiveMaximum);
  }
  if (Array.isArray(value)) {
    bound('minItems', value.length < schema.minItems);
    bound('maxItems', value.length > schema.maxItems);
    if (schema.uniqueItems && new Set(value.map((v) => JSON.stringify(v))).size !== value.length) {
      errors.push(`${path}: uniqueItems`);
    }
    const prefix: Schema[] = schema.prefixItems ?? [];
    value.forEach((item, i) => {
      const sub = i < prefix.length ? prefix[i] : schema.items;
      if (sub !== undefined) errors.push(...sub1(sub, item, `${path}[${i}]`));
    });
  }
  if (actual === 'object') {
    for (const name of schema.required ?? []) if (!(name in value)) errors.push(`${path}: required ${name}`);
    bound('minProperties', Object.keys(value).length < schema.minProperties);
    for (const [name, item] of Object.entries(value)) {
      let matched = false;
      if (schema.properties && name in schema.properties) {
        matched = true;
        errors.push(...sub1(schema.properties[name], item, `${path}.${name}`));
      }
      for (const [pattern, sub] of Object.entries(schema.patternProperties ?? {})) {
        if (new RegExp(pattern, 'u').test(name)) {
          matched = true;
          errors.push(...sub1(sub, item, `${path}.${name}`));
        }
      }
      if (!matched && schema.additionalProperties !== undefined) {
        errors.push(...sub1(schema.additionalProperties, item, `${path}.${name}`));
      }
      if (schema.propertyNames !== undefined) {
        errors.push(...sub1(schema.propertyNames, name, `${path}{${name}}`));
      }
    }
  }
  for (const sub of schema.allOf ?? []) errors.push(...sub1(sub, value, path));
  if (schema.anyOf && !schema.anyOf.some(passes)) errors.push(`${path}: matches no anyOf branch`);
  if (schema.oneOf) {
    const n = schema.oneOf.filter(passes).length;
    if (n !== 1) errors.push(`${path}: matches ${n} oneOf branches`);
  }
  if (schema.not !== undefined && passes(schema.not)) errors.push(`${path}: not`);
  if (schema.if !== undefined) {
    const branch = passes(schema.if) ? schema.then : schema.else;
    if (branch !== undefined) errors.push(...sub1(branch, value, path));
  }
  return errors;
}
