export function valueInFewWords(value: unknown, missing: string): string {
  if (value === undefined) {
    return missing;
  }
  if (typeof value === 'boolean') {
    return value ? 'On' : 'Off';
  }
  if (value === null || value === '') {
    return 'Empty';
  }
  if (Array.isArray(value)) {
    return value.length === 0
      ? 'None'
      : value.map((item) => (typeof item === 'string' ? item : JSON.stringify(item))).join(', ');
  }
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : JSON.stringify(value);
}
