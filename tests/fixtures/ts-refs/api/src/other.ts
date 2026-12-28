export function total(n: number) { return n; }

export function unrelated(row: { amount: number }) {
  return total(row.amount);
}
