import { ensureGuestIdentity, supabase } from './lib/supabase';
import { currentSessionIdentity, isCurrentSession, runIdentityBound, type SessionIdentity } from './session-lifecycle';

export type TripExpense = {
  id: string;
  trip_id: string;
  title: string;
  amount: number;
  currency: string;
  paid_by: string;
  shared_by: string[];
  paid_by_id?: string | null;
  shared_by_ids?: string[];
  receipt_path?: string | null;
  receipt_currency?: string | null;
  receipt_amount?: number | null;
  receipt_vendor?: string | null;
  receipt_date?: string | null;
  receipt_extraction?: Record<string, unknown> | null;
  conversion_rate?: number | null;
  conversion_note?: string | null;
  created_at: string;
  updated_at: string;
};

export type ReceiptExtraction = {
  total_amount: number | null;
  currency: string | null;
  currency_confident: boolean;
  vendor_name: string | null;
  receipt_date: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isReceiptExtraction(value: unknown): value is ReceiptExtraction {
  if (!isRecord(value)) return false;
  const total = value.total_amount;
  const currency = value.currency;
  const vendor = value.vendor_name;
  const date = value.receipt_date;
  return (total === null || (typeof total === 'number' && Number.isFinite(total)))
    && (currency === null || typeof currency === 'string')
    && typeof value.currency_confident === 'boolean'
    && (vendor === null || typeof vendor === 'string')
    && (date === null || typeof date === 'string');
}

async function clientOrThrow() {
  if (!supabase) throw new Error('Supabase is not configured for this build.');
  const user = await ensureGuestIdentity();
  if (!user) throw new Error('No active Supabase session.');
  const identity = currentSessionIdentity();
  if (!identity || identity.userId !== user.id) throw new Error('Session is not ready. Please try again.');
  return { client: supabase, user, identity };
}

function assertCurrent(identity: SessionIdentity) {
  if (!isCurrentSession(identity)) throw new Error('Session changed while this expense was being processed. Please try again.');
}
export async function listTripExpenses(tripId: string) {
  const { client } = await clientOrThrow();
  const { data, error } = await client.from('trip_expenses').select('id, trip_id, title, amount, currency, paid_by, shared_by, paid_by_id, shared_by_ids, receipt_path, receipt_currency, receipt_amount, receipt_vendor, receipt_date, receipt_extraction, conversion_rate, conversion_note, created_at, updated_at').eq('trip_id', tripId).order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []).map((row) => ({ ...row, amount: Number(row.amount), receipt_amount: row.receipt_amount == null ? null : Number(row.receipt_amount), shared_by: Array.isArray(row.shared_by) ? row.shared_by.filter((value): value is string => typeof value === 'string') : [], shared_by_ids: Array.isArray(row.shared_by_ids) ? row.shared_by_ids.filter((value): value is string => typeof value === 'string') : [] })) as TripExpense[];
}

const expenseSelect = 'id, trip_id, title, amount, currency, paid_by, shared_by, paid_by_id, shared_by_ids, receipt_path, receipt_currency, receipt_amount, receipt_vendor, receipt_date, receipt_extraction, conversion_rate, conversion_note, created_at, updated_at';

export async function uploadReceipt(uri: string, tripId: string, expenseId = `receipt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`) {
  const { client, user, identity } = await clientOrThrow();
  assertCurrent(identity);
  const response = await runIdentityBound(identity, () => fetch(uri));
  if (!response.ok) throw new Error('Could not read the receipt photo.');
  const body = await response.arrayBuffer();
  assertCurrent(identity);
  const path = `${user.id}/${tripId}/${expenseId}.jpg`;
  const { error } = await runIdentityBound(identity, () => client.storage.from('trip-receipts').upload(path, body, { contentType: 'image/jpeg', upsert: true }));
  if (error) throw error;
  assertCurrent(identity);
  return path;
}

export async function scanReceipt(receiptPath: string, tripId: string) {
  const { client, identity } = await clientOrThrow();
  assertCurrent(identity);
  const { data, error } = await runIdentityBound(identity, () => client.functions.invoke('receipt-scan', { body: { receiptPath, tripId } }));
  if (error) throw error;
  assertCurrent(identity);
  const payload: unknown = data;
  if (!isRecord(payload) || !isReceiptExtraction(payload.extraction)) throw new Error('The receipt reader returned an invalid result. You can enter the expense manually.');
  const rawExtraction = isRecord(payload.raw_extraction) ? payload.raw_extraction : payload.extraction;
  return { extraction: payload.extraction, raw_extraction: rawExtraction };
}

type ExpenseInput = { tripId?: string; title: string; amount: number; currency: string; paidBy: string; sharedBy: string[]; paidById?: string; sharedByIds?: string[]; receiptPath?: string; receiptCurrency?: string; receiptAmount?: number; conversionRate?: number; conversionNote?: string; receiptVendor?: string; receiptDate?: string; receiptExtraction?: Record<string, unknown> };

export async function createTripExpense(input: ExpenseInput) {
  const { client, user, identity } = await clientOrThrow();
  assertCurrent(identity);
  const { data, error } = await client.from('trip_expenses').insert({ trip_id: input.tripId, title: input.title.trim(), amount: input.amount, currency: input.currency, paid_by: input.paidBy, shared_by: input.sharedBy, paid_by_id: input.paidById || null, shared_by_ids: input.sharedByIds || [], receipt_path: input.receiptPath || null, receipt_currency: input.receiptCurrency || null, receipt_amount: input.receiptAmount ?? null, receipt_vendor: input.receiptVendor || null, receipt_date: input.receiptDate || null, receipt_extraction: input.receiptExtraction || null, conversion_rate: input.conversionRate ?? null, conversion_note: input.conversionNote || null, created_by: user.id }).select(expenseSelect).single();
  if (error) throw error;
  assertCurrent(identity);
  return { ...data, amount: Number(data.amount), shared_by: data.shared_by as string[] } as TripExpense;
}

export async function updateTripExpense(id: string, input: ExpenseInput) {
  const { client, identity } = await clientOrThrow();
  assertCurrent(identity);
  const { data, error } = await client.from('trip_expenses').update({ title: input.title.trim(), amount: input.amount, currency: input.currency, paid_by: input.paidBy, shared_by: input.sharedBy, paid_by_id: input.paidById || null, shared_by_ids: input.sharedByIds || [], receipt_path: input.receiptPath || null, receipt_currency: input.receiptCurrency || null, receipt_amount: input.receiptAmount ?? null, receipt_vendor: input.receiptVendor || null, receipt_date: input.receiptDate || null, receipt_extraction: input.receiptExtraction || null, conversion_rate: input.conversionRate ?? null, conversion_note: input.conversionNote || null, updated_at: new Date().toISOString() }).eq('id', id).select(expenseSelect).single();
  if (error) throw error;
  assertCurrent(identity);
  return { ...data, amount: Number(data.amount), shared_by: data.shared_by as string[] } as TripExpense;
}

export async function deleteTripExpense(id: string) {
  const { client, identity } = await clientOrThrow();
  assertCurrent(identity);
  const { error } = await client.from('trip_expenses').delete().eq('id', id);
  if (error) throw error;
  assertCurrent(identity);
}
