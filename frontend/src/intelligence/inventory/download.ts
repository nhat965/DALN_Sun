// Only called from explicit local export actions. No file paths or remote destinations.
export function downloadRecord(record: unknown, parts: string[]) {
  const data = new Blob([JSON.stringify(record, null, 2) + '\n'], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(data);
  a.download = parts.join('_') + '.json';
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}
