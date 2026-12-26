export type StockSlice = {
  locationId: string;
  locationCode: string;
  available: number;
};

export type Allocation = {
  locationId: string;
  locationCode: string;
  qty: number;
};

export function allocate(rows: StockSlice[], qty: number): Allocation[] | null {
  if (!Number.isInteger(qty) || qty <= 0) return null;
  const taken: Allocation[] = [];
  let need = qty;
  for (const row of rows) {
    if (need === 0) break;
    const piece = Math.min(need, row.available);
    if (piece <= 0) continue;
    taken.push({ locationId: row.locationId, locationCode: row.locationCode, qty: piece });
    need -= piece;
  }
  return need === 0 ? taken : null;
}
