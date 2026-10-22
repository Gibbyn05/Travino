// @ts-nocheck
import { Ionicons } from '@expo/vector-icons';
import { useMemo, useState } from 'react';
import { Alert, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { Field, Sheet } from '@/src/forms';
import { useTravel } from '@/src/store';
import { colors, fonts } from '@/src/theme';
import { Card, PrimaryButton, Section } from '@/src/ui';
import { countryInfoFor } from '@/src/travel-info';
import { createTripExpense, deleteTripExpense, listTripExpenses, TripExpense, updateTripExpense } from '@/src/expenses';
import { useCallback, useEffect } from 'react';

type Balance = { name: string; paid: number; share: number; net: number };

export default function TripExpensesScreen() {
  const { selectedTrip, profileName } = useTravel();
  const [expenses, setExpenses] = useState<TripExpense[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editor, setEditor] = useState<TripExpense | 'new' | null>(null);
  const tripId = selectedTrip?.sharedTripId || selectedTrip?.id || '';
  const people = useMemo(() => Array.from(new Set([profileName || 'You', ...(selectedTrip?.members ?? [])].filter(Boolean))), [profileName, selectedTrip?.members]);
  const currency = (selectedTrip as any)?.currency || countryInfoFor(selectedTrip?.country ?? '')?.currency || 'NOK';
  const load = useCallback(async () => {
    if (!tripId) return;
    setLoading(true); setError('');
    try { setExpenses(await listTripExpenses(tripId)); }
    catch (reason) { console.error('[Expenses] Could not load expenses', reason); setError(reason instanceof Error ? reason.message : 'Could not load expenses.'); }
    finally { setLoading(false); }
  }, [tripId]);
  useEffect(() => { load(); }, [load]);
  if (!selectedTrip) return null;
  const balances = calculateBalances(expenses, people);
  const transfers = settle(balances);
  return <View style={s.page}>
    <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
      <View style={s.header}><Pressable accessibilityRole="button" accessibilityLabel="Back to trip" onPress={() => router.back()} style={s.back}><Ionicons name="arrow-back" size={23} color={colors.text}/></Pressable><View style={{ flex: 1 }}><Text style={s.eyebrow}>{selectedTrip.title}</Text><Text style={s.title}>Expenses</Text></View><Pressable accessibilityRole="button" accessibilityLabel="Add expense" onPress={() => setEditor('new')} style={s.addCircle}><Ionicons name="add" size={23} color="#FFFFFF"/></Pressable></View>
      {error ? <View style={s.errorBox}><Text style={s.error}>{error}</Text><Pressable onPress={load} style={s.retry}><Text style={s.retryText}>Retry</Text></Pressable></View> : null}
      <PrimaryButton title="Add expense" icon="add" onPress={() => setEditor('new')}/>
      <Section title="Expenses"><Card style={s.card}>{loading ? <Text style={s.muted}>Loading expenses…</Text> : expenses.length ? expenses.map((expense) => <Pressable key={expense.id} accessibilityRole="button" accessibilityLabel={`Edit ${expense.title}`} onPress={() => setEditor(expense)} style={s.expenseRow}><View style={s.expenseIcon}><Ionicons name="receipt-outline" size={19} color={colors.blue}/></View><View style={s.rowBody}><Text style={s.rowTitle}>{expense.title}</Text><Text style={s.rowCopy}>Paid by {expense.paid_by}</Text></View><Text style={s.amount}>{formatMoney(expense.amount, expense.currency)}</Text><Ionicons name="chevron-forward" size={18} color={colors.muted}/></Pressable>) : <Text style={s.muted}>No expenses yet. Add the first shared cost.</Text>}</Card></Section>
      <Section title="Balance"><Card style={s.card}>{balances.map((balance) => <View key={balance.name} style={s.balanceRow}><View style={s.rowBody}><Text style={s.rowTitle}>{balance.name}</Text><Text style={s.rowCopy}>Paid {formatMoney(balance.paid, currency)} · Share {formatMoney(balance.share, currency)}</Text></View><Text style={[s.balanceValue, balance.net > 0.005 ? s.owed : balance.net < -0.005 ? s.owes : s.settled]}>{balance.net > 0.005 ? `Owed ${formatMoney(balance.net, currency)}` : balance.net < -0.005 ? `Owes ${formatMoney(Math.abs(balance.net), currency)}` : 'Settled'}</Text></View>)}</Card></Section>
      <Section title="Who owes whom"><Card style={s.card}>{transfers.length ? transfers.map((transfer, index) => <View key={`${transfer.from}-${transfer.to}-${index}`} style={s.transfer}><Ionicons name="swap-horizontal-outline" size={20} color={colors.blue}/><Text style={s.transferText}>{transfer.from} owes {transfer.to} {formatMoney(transfer.amount, currency)}</Text></View>) : <Text style={s.muted}>Everyone is settled up.</Text>}</Card></Section>
    </ScrollView>
    {editor && <ExpenseEditor expense={editor === 'new' ? null : editor} people={people} currency={currency} onClose={() => setEditor(null)} onSaved={(saved) => { setExpenses((current) => [saved, ...current.filter((item) => item.id !== saved.id)].sort((a, b) => b.created_at.localeCompare(a.created_at))); setEditor(null); }} onDeleted={(id) => { setExpenses((current) => current.filter((item) => item.id !== id)); setEditor(null); }} />}
  </View>;
}

function ExpenseEditor({ expense, people, currency, onClose, onSaved, onDeleted }: { expense: TripExpense | null; people: string[]; currency: string; onClose: () => void; onSaved: (expense: TripExpense) => void; onDeleted: (id: string) => void }) {
  const { selectedTrip } = useTravel();
  const [title, setTitle] = useState(expense?.title ?? '');
  const [amount, setAmount] = useState(expense ? String(expense.amount) : '');
  const [paidBy, setPaidBy] = useState(expense?.paid_by ?? people[0] ?? 'You');
  const [sharedBy, setSharedBy] = useState<string[]>(expense?.shared_by?.length ? expense.shared_by : people);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const toggleShare = (name: string) => setSharedBy((current) => current.includes(name) ? current.filter((item) => item !== name) : [...current, name]);
  const save = async () => {
    const value = Number(amount.replace(',', '.'));
    if (!title.trim() || !Number.isFinite(value) || value <= 0 || !paidBy || !sharedBy.length) { setError('Add a title, a valid amount, a payer and at least one person sharing.'); return; }
    if (!selectedTrip) return;
    setSaving(true); setError(''); Keyboard.dismiss();
    try {
      const input = { title, amount: Math.round(value * 100) / 100, currency, paidBy, sharedBy };
      const saved = expense ? await updateTripExpense(expense.id, input) : await createTripExpense({ tripId: selectedTrip.sharedTripId || selectedTrip.id, ...input });
      onSaved(saved);
    } catch (reason) { console.error('[Expenses] Could not save expense', reason); setError(reason instanceof Error ? reason.message : 'Could not save expense.'); }
    finally { setSaving(false); }
  };
  const remove = () => { if (!expense) return; Alert.alert('Delete expense?', 'This removes it for everyone in the trip.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: async () => { try { await deleteTripExpense(expense.id); onDeleted(expense.id); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not delete expense.'); } } }]); };
  return <Sheet visible title={expense ? 'Edit expense' : 'Add expense'} onClose={onClose}>
    <Field value={title} onChangeText={setTitle} placeholder="What was it?"/>
    <Text style={s.sheetLabel}>Amount ({currency})</Text><TextInput value={amount} onChangeText={setAmount} placeholder="0.00" placeholderTextColor={colors.muted} keyboardType="decimal-pad" style={s.amountInput}/>
    <Text style={s.sheetLabel}>Who paid?</Text><View style={s.choiceWrap}>{people.map((name) => <Pressable key={name} onPress={() => setPaidBy(name)} style={[s.choice, paidBy === name && s.choiceSelected]}><Text style={[s.choiceText, paidBy === name && s.choiceTextSelected]}>{name}</Text></Pressable>)}</View>
    <Text style={s.sheetLabel}>Who shares the cost?</Text><View style={s.choiceWrap}>{people.map((name) => <Pressable key={name} onPress={() => toggleShare(name)} style={[s.choice, sharedBy.includes(name) && s.choiceSelected]}><Ionicons name={sharedBy.includes(name) ? 'checkmark-circle' : 'ellipse-outline'} size={16} color={sharedBy.includes(name) ? colors.blue : colors.muted}/><Text style={[s.choiceText, sharedBy.includes(name) && s.choiceTextSelected]}>{name}</Text></Pressable>)}</View>
    {error ? <Text accessibilityRole="alert" style={s.formError}>{error}</Text> : null}
    {expense ? <Pressable onPress={remove} style={s.delete}><Ionicons name="trash-outline" size={17} color={colors.pink}/><Text style={s.deleteText}>Delete expense</Text></Pressable> : null}
    <PrimaryButton title={saving ? 'Saving…' : expense ? 'Save changes' : 'Add expense'} icon="checkmark" disabled={saving} onPress={save}/>
  </Sheet>;
}

function calculateBalances(expenses: TripExpense[], people: string[]): Balance[] {
  const result = new Map(people.map((name) => [name, { name, paid: 0, share: 0, net: 0 }]));
  for (const expense of expenses) {
    const payer = result.get(expense.paid_by) ?? { name: expense.paid_by, paid: 0, share: 0, net: 0 };
    payer.paid += expense.amount; result.set(expense.paid_by, payer);
    const shares = expense.shared_by.filter((name) => result.has(name));
    const each = shares.length ? expense.amount / shares.length : 0;
    for (const name of shares) { const balance = result.get(name)!; balance.share += each; }
  }
  return Array.from(result.values()).map((balance) => ({ ...balance, net: balance.paid - balance.share }));
}

function settle(balances: Balance[]) {
  const creditors = balances.filter((item) => item.net > .005).map((item) => ({ name: item.name, amount: item.net }));
  const debtors = balances.filter((item) => item.net < -.005).map((item) => ({ name: item.name, amount: -item.net }));
  const result: { from: string; to: string; amount: number }[] = [];
  let d = 0; let c = 0;
  while (d < debtors.length && c < creditors.length) { const amount = Math.min(debtors[d].amount, creditors[c].amount); result.push({ from: debtors[d].name, to: creditors[c].name, amount }); debtors[d].amount -= amount; creditors[c].amount -= amount; if (debtors[d].amount < .005) d += 1; if (creditors[c].amount < .005) c += 1; }
  return result;
}

function formatMoney(amount: number, currency: string) { return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: currency === 'JPY' ? 0 : 2 }).format(amount); }

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background }, content: { padding: 20, paddingTop: 64, paddingBottom: 42, gap: 4 }, header: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 20 }, back: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' }, eyebrow: { color: colors.muted, fontSize: 13 }, title: { color: colors.text, fontFamily: fonts.heading, fontSize: 36, lineHeight: 43 }, addCircle: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.blue }, errorBox: { padding: 12, borderRadius: 14, backgroundColor: '#FFF0F1', marginBottom: 12 }, error: { color: '#A4232B', fontSize: 14, lineHeight: 20 }, retry: { marginTop: 7, alignSelf: 'flex-start' }, retryText: { color: colors.pink, fontWeight: '700' }, card: { padding: 12 }, expenseRow: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border }, expenseIcon: { width: 38, height: 38, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.blueSoft }, rowBody: { flex: 1, minWidth: 0 }, rowTitle: { color: colors.text, fontSize: 16, fontWeight: '700' }, rowCopy: { color: colors.muted, fontSize: 13, marginTop: 3 }, amount: { color: colors.text, fontSize: 15, fontWeight: '800' }, muted: { color: colors.muted, fontSize: 15, lineHeight: 22, padding: 6 }, balanceRow: { minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border }, balanceValue: { fontSize: 13, fontWeight: '800' }, owed: { color: '#25885C' }, owes: { color: colors.pink }, settled: { color: colors.muted }, transfer: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 10 }, transferText: { color: colors.text, fontSize: 15, fontWeight: '700' }, sheetLabel: { color: colors.text, fontSize: 14, fontWeight: '800', marginTop: 14, marginBottom: 7 }, amountInput: { minHeight: 50, paddingHorizontal: 14, borderRadius: 14, borderWidth: 1, borderColor: colors.border, color: colors.text, fontSize: 18, backgroundColor: colors.surface }, choiceWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, choice: { minHeight: 38, paddingHorizontal: 12, borderRadius: 19, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, flexDirection: 'row', alignItems: 'center', gap: 6 }, choiceSelected: { borderColor: colors.blue, backgroundColor: colors.blueSoft }, choiceText: { color: colors.muted, fontSize: 14, fontWeight: '700' }, choiceTextSelected: { color: colors.blue }, formError: { color: '#A4232B', fontSize: 14, lineHeight: 20, marginTop: 12 }, delete: { minHeight: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, marginTop: 10 }, deleteText: { color: colors.pink, fontWeight: '700' },
});
