import { ensureGuestIdentity, supabase } from './lib/supabase';

export type TripExpense = {
  id: string;
  trip_id: string;
  title: string;
  amount: number;
  currency: string;
  paid_by: string;
  shared_by: string[];
  created_at: string;
  updated_at: string;
};

async function clientOrThrow() {
  if (!supabase) throw new Error('Supabase is not configured for this build.');
  const user = await ensureGuestIdentity();
  if (!user) throw new Error('No active Supabase session.');
  return { client: supabase, user };
}

export async function listTripExpenses(tripId: string) {
  const { client } = await clientOrThrow();
  const { data, error } = await client.from('trip_expenses').select('id, trip_id, title, amount, currency, paid_by, shared_by, created_at, updated_at').eq('trip_id', tripId).order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []).map((row) => ({ ...row, amount: Number(row.amount), shared_by: Array.isArray(row.shared_by) ? row.shared_by.filter((value): value is string => typeof value === 'string') : [] })) as TripExpense[];
}

export async function createTripExpense(input: { tripId: string; title: string; amount: number; currency: string; paidBy: string; sharedBy: string[] }) {
  const { client, user } = await clientOrThrow();
  const { data, error } = await client.from('trip_expenses').insert({ trip_id: input.tripId, title: input.title.trim(), amount: input.amount, currency: input.currency, paid_by: input.paidBy, shared_by: input.sharedBy, created_by: user.id }).select('id, trip_id, title, amount, currency, paid_by, shared_by, created_at, updated_at').single();
  if (error) throw error;
  return { ...data, amount: Number(data.amount), shared_by: data.shared_by as string[] } as TripExpense;
}

export async function updateTripExpense(id: string, input: { title: string; amount: number; currency: string; paidBy: string; sharedBy: string[] }) {
  const { client } = await clientOrThrow();
  const { data, error } = await client.from('trip_expenses').update({ title: input.title.trim(), amount: input.amount, currency: input.currency, paid_by: input.paidBy, shared_by: input.sharedBy, updated_at: new Date().toISOString() }).eq('id', id).select('id, trip_id, title, amount, currency, paid_by, shared_by, created_at, updated_at').single();
  if (error) throw error;
  return { ...data, amount: Number(data.amount), shared_by: data.shared_by as string[] } as TripExpense;
}

export async function deleteTripExpense(id: string) {
  const { client } = await clientOrThrow();
  const { error } = await client.from('trip_expenses').delete().eq('id', id);
  if (error) throw error;
}
