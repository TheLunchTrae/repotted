export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Undefined when a key on the way holds no record. */
export function getIn(value: unknown, keys: readonly string[]): unknown {
  return keys.reduce<unknown>((current, key) => (isRecord(current) ? current[key] : undefined), value);
}

export function pickDefined<T extends object, K extends keyof T>(source: T, keys: readonly K[]): Partial<Pick<T, K>> {
  const result: Partial<Pick<T, K>> = {};
  for (const key of keys) {
    if (source[key] !== undefined) {
      result[key] = source[key];
    }
  }
  return result;
}

export function removeAtPathAndPruneEmptyParents(root: object, path: readonly string[]): void {
  const [key, ...rest] = path;
  if (key === undefined) {
    return;
  }
  const child: unknown = Reflect.get(root, key);
  if (rest.length > 0) {
    if (!isRecord(child)) {
      return;
    }
    removeAtPathAndPruneEmptyParents(child, rest);
    if (Object.keys(child).length > 0) {
      return;
    }
  }
  Reflect.deleteProperty(root, key);
}
