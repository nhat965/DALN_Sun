// JSON fields from a validated evidence envelope. Arrays retain their order.
// Compare these to the server digest for consistency, not proof of authorship.
export async function evidenceDigest(value: unknown) {
  const text = JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v) ?
    Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}
