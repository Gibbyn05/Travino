import type { PackingItem, Trip } from './store';

export type CanonicalPackingRow = Record<string, unknown> & {
  id?: unknown;
  completed?: boolean | null;
  assigned_to?: string | null;
  visibility?: string | null;
  created_by?: string | null;
};

/**
 * Replaces only packing fields confirmed by the canonical server snapshot.
 * Local private items that are intentionally absent from the shared snapshot
 * remain untouched.
 */
export function reconcileRejectedPacking(trip: Trip, rows: CanonicalPackingRow[]): Trip {
  const authoritative = new Map(rows.filter((row) => typeof row.id === 'string').map((row) => [row.id as string, row]));
  const packing = trip.packing.map((item: PackingItem) => {
    const row = authoritative.get(item.id);
    if (!row) return item;
    return {
      ...item,
      done: Boolean(row.completed),
      assignedTo: typeof row.assigned_to === 'string' ? row.assigned_to : undefined,
      visibility: row.visibility === 'shared' ? 'shared' as const : 'private' as const,
      createdBy: typeof row.created_by === 'string' ? row.created_by : item.createdBy,
    };
  });
  return { ...trip, packing };
}
