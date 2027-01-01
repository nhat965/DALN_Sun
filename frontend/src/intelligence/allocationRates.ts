// Keep a true binary32 tie visible, but never create a tie by rounding.
// The weekly cutoff and the P3 reservation can both be relevant in one row.
const formats = Array.from({ length: 7 }, (_, i) =>
  new Intl.NumberFormat('vi-VN', { style: 'percent', maximumFractionDigits: i + 1 }));

// P2 uses binary64 cumulative mass. A value just over 10% must not
// appear to explain a single release when the actual schedule opens two.
export function historicalShare(mass: readonly number[], hour: number, released: number) {
  const sum = (a: number, b: number) => a + b;
  const value = mass.slice(0, hour - 5).reduce(sum, 0) / mass.reduce(sum, 0);
  const edges = [(released - 1) / 10, released / 10];
  const fmt = formats.find(f => edges.every(edge => edge === value || f.format(edge) !== f.format(value)));
  if (fmt) return fmt.format(value);
  const edge = edges.find(x => formats[0].format(x) === formats[0].format(value))!;
  return (value > edge ? 'hơn ' : 'dưới ') + formats[0].format(edge);
}

export function riskFormatter(values: readonly number[]) {
  const unique = [...new Set(values.map(Math.fround))];
  return formats.find(f => new Set(unique.map(f.format)).size === unique.length) ?? formats.at(-1)!;
}

type Compared = { score: number | null; decisions: ReadonlyArray<{ floor: number | null } | null> };
export function allocationRates(row: Compared, threshold: number) {
  const floors = row.decisions.map(d => d?.floor ?? null);
  const values = [row.score, threshold, ...floors].filter((v): v is number => v !== null);
  const formatter = riskFormatter(values);
  const render = (v: number | null) => v === null ? '—' : formatter.format(Math.fround(v));
  return { score: render(row.score), threshold: render(threshold), floors: floors.map(render),
    expanded: formatter !== formats[0] };
}
