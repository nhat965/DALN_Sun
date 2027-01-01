// Outcome matching is deliberately separate from the hourly input and selector.
export function reviewAllocation(stockAt, hour, through = 21) {
  for (let lead = 1; lead <= 3; lead++) {
    if (hour + lead > through) return { status: 'PENDING', lead: null };
    const stock = stockAt(hour + lead);
    if (stock == null) return { status: 'INCOMPLETE', lead: null };
    if (stock === 1) return { status: lead === 1 ? 'NEAR' : 'EARLY', lead };
  }
  return { status: 'FALSE', lead: 0 };
}
