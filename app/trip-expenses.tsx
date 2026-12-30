import { Ionicons } from '@expo/vector-icons';
import { useMemo, useState } from 'react';
import { Alert, Image, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { router } from 'expo-router';
import { Field, Sheet } from '@/src/forms';
import { useTravel } from '@/src/store';
import { colors, fonts } from '@/src/theme';
import { Card, PrimaryButton, Section } from '@/src/ui';
import { countryInfoFor } from '@/src/travel-info';
import { createTripExpense, deleteTripExpense, listTripExpenses, scanReceipt as scanReceiptWithAI, TripExpense, updateTripExpense, uploadReceipt } from '@/src/expenses';
import { ensureGuestIdentity } from '@/src/lib/supabase';
import { useCallback, useEffect } from 'react';

type Balance = { name: string; paid: number; share: number; net: number };

export default function TripExpensesScreen() {
  const { selectedTrip, profileName, homeCountry } = useTravel();
  const [expenses, setExpenses] = useState<TripExpense[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editor, setEditor] = useState<TripExpense | 'new' | null>(null);
  const [currentUserId, setCurrentUserId] = useState('');
  const tripId = selectedTrip?.sharedTripId || selectedTrip?.id || '';
  useEffect(() => { void ensureGuestIdentity().then((user) => setCurrentUserId(user?.id || '')).catch(() => undefined); }, []);
  const people = useMemo(() => {
    const members = selectedTrip?.sharedMembers?.length ? selectedTrip.sharedMembers.map((member) => ({ id: member.accountId, name: String(member.displayName || 'Traveler'), role: member.role })) : (selectedTrip?.members ?? []).map((name) => ({ id: selectedTrip?.memberAccountIds?.[name] || `legacy:${name}`, name: String(name || 'Traveler'), role: 'member' }));
    const own = { id: currentUserId || 'me', name: profileName || 'You', role: 'member' };
    const unique = Array.from(new Map([own, ...members].map((member) => [member.id, member])).values());
    const counts = unique.reduce<Record<string, number>>((result, member) => { result[member.name] = (result[member.name] || 0) + 1; return result; }, {});
    return unique.map((member) => counts[member.name] > 1 ? { ...member, name: `${member.name}${member.id === own.id ? ' (you)' : ' (member)'}` } : member);
  }, [currentUserId, profileName, selectedTrip?.memberAccountIds, selectedTrip?.members, selectedTrip?.sharedMembers]);
  const currency = selectedTrip?.currency || countryInfoFor(selectedTrip?.country ?? '')?.currency || 'NOK';
  const homeCurrency = countryInfoFor(homeCountry || 'Norway')?.currency || 'NOK';
  const load = useCallback(async () => {
    if (!tripId) return;
    setLoading(true); setError('');
    try { setExpenses(await listTripExpenses(tripId)); }
    catch (reason) { console.error('[Expenses] Could not load expenses', reason); setError(reason instanceof Error ? reason.message : 'Could not load expenses.'); }
    finally { setLoading(false); }
  }, [tripId]);
  useEffect(() => { load(); }, [load]);
  if (!selectedTrip) return null;
  const balances = calculateBalances(expenses, people.map((person) => person.name));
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
    {editor && <ExpenseEditor expense={editor === 'new' ? null : editor} people={people} currency={currency} homeCurrency={homeCurrency} currentUserId={currentUserId} onClose={() => setEditor(null)} onSaved={(saved) => { setExpenses((current) => [saved, ...current.filter((item) => item.id !== saved.id)].sort((a, b) => b.created_at.localeCompare(a.created_at))); setEditor(null); }} onDeleted={(id) => { setExpenses((current) => current.filter((item) => item.id !== id)); setEditor(null); }} />}
  </View>;
}

function ExpenseEditor({ expense, people, currency, homeCurrency, currentUserId, onClose, onSaved, onDeleted }: { expense: TripExpense | null; people: { id: string; name: string; role?: string }[]; currency: string; homeCurrency: string; currentUserId: string; onClose: () => void; onSaved: (expense: TripExpense) => void; onDeleted: (id: string) => void }) {
  const { selectedTrip } = useTravel();
  const [title, setTitle] = useState(expense?.title ?? '');
  const [amount, setAmount] = useState(expense ? String(expense.amount) : '');
  const [paidById, setPaidById] = useState(expense?.paid_by_id || people.find((person) => person.name === expense?.paid_by)?.id || people[0]?.id || '');
  const [sharedByIds, setSharedByIds] = useState<string[]>(expense?.shared_by_ids?.length ? expense.shared_by_ids : people.map((person) => person.id));
  const [receiptUri, setReceiptUri] = useState('');
  const [receiptPath, setReceiptPath] = useState(expense?.receipt_path || '');
  const [receiptCurrency, setReceiptCurrency] = useState(expense?.receipt_currency || '');
  const [receiptAmount, setReceiptAmount] = useState(expense?.receipt_amount ? String(expense.receipt_amount) : '');
  const [receiptVendor, setReceiptVendor] = useState(expense?.receipt_vendor || '');
  const [receiptDate, setReceiptDate] = useState(expense?.receipt_date || '');
  const [receiptExtraction, setReceiptExtraction] = useState<Record<string, unknown> | undefined>(expense?.receipt_extraction || undefined);
  const [conversionNote, setConversionNote] = useState(expense?.conversion_note || '');
  const [conversionRate, setConversionRate] = useState<number | undefined>(expense?.conversion_rate ?? undefined);
  const [converting, setConverting] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const selectedPayer = people.find((person) => person.id === paidById) || people[0];
  const toggleShare = (id: string) => setSharedByIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  const convertReceipt = async () => {
    const source = receiptCurrency.trim().toUpperCase();
    const value = Number(receiptAmount.replace(',', '.'));
    if (!source || !Number.isFinite(value) || value <= 0) { setError('Confirm the receipt currency and total before converting.'); return; }
    if (source === homeCurrency) { setConversionRate(1); setAmount(value.toFixed(2)); setConversionNote(`${source} ${value.toFixed(2)} = ${homeCurrency} ${value.toFixed(2)}`); return; }
    setConverting(true); setError('');
    try {
      const response = await fetch(`https://api.frankfurter.app/latest?amount=${encodeURIComponent(value)}&from=${encodeURIComponent(source)}&to=${encodeURIComponent(homeCurrency)}`);
      if (!response.ok) throw new Error('The exchange rate service is unavailable. Confirm the conversion manually.');
      const body = await response.json();
      const converted = Number(body?.rates?.[homeCurrency]);
      if (!Number.isFinite(converted)) throw new Error('No exchange rate was returned. Confirm the conversion manually.');
      const rate = converted / value;
      setConversionRate(rate);
      setAmount(converted.toFixed(2));
      setConversionNote(`${source} ${value.toFixed(2)} ≈ ${homeCurrency} ${converted.toFixed(2)} (rate ${rate.toFixed(4)})`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not fetch an exchange rate.'); }
    finally { setConverting(false); }
  };
  const processReceipt = async (uri: string) => {
    if (!selectedTrip) return;
    setReceiptUri(uri);
    setScanning(true);
    setError('');
    try {
      const path = await uploadReceipt(uri, selectedTrip.sharedTripId || selectedTrip.id);
      setReceiptPath(path);
      const result = await scanReceiptWithAI(path, selectedTrip.sharedTripId || selectedTrip.id);
      const extracted = result.extraction;
      setReceiptExtraction(result.raw_extraction);
      if (!title.trim() && extracted.vendor_name) setTitle(extracted.vendor_name);
      if (extracted.total_amount !== null) {
        setReceiptAmount(String(extracted.total_amount));
        setAmount(String(extracted.total_amount));
      }
      setReceiptCurrency(extracted.currency || '');
      setReceiptVendor(extracted.vendor_name || '');
      setReceiptDate(extracted.receipt_date || '');
      setConversionNote('Read from your receipt, please check before saving.');
    } catch (reason) {
      console.error('[Expenses] receipt extraction failed', reason);
      setError('We could not read this receipt. You can enter the expense manually.');
    } finally { setScanning(false); }
  };
  const scanReceipt = async (source: 'camera' | 'library' = 'camera') => {
    try {
      if (source === 'camera') {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) { setError('Camera access is needed to scan a receipt. You can still add the expense manually.'); return; }
      } else {
        const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!permission.granted) { setError('Photo access is needed to choose a receipt. You can still add the expense manually.'); return; }
      }
      const result = source === 'camera'
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], allowsEditing: false, quality: 1 })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: false, quality: 1 });
      if (result.canceled || !result.assets?.[0]?.uri) return;
      const prepared = await ImageManipulator.manipulateAsync(result.assets[0].uri, [{ resize: { width: 1600 } }], { compress: .8, format: ImageManipulator.SaveFormat.JPEG });
      await processReceipt(prepared.uri);
    } catch (reason) { console.error('[Expenses] receipt scan failed', reason); setError(reason instanceof Error ? reason.message : 'Could not read the receipt photo.'); }
  };
  const save = async () => {
    const value = Number(amount.replace(',', '.'));
    const selectedShares = people.filter((person) => sharedByIds.includes(person.id));
    if (!title.trim() || !Number.isFinite(value) || value <= 0 || !selectedPayer?.id || !selectedShares.length) { setError('Add a title, a valid amount, a payer and at least one person sharing.'); return; }
    if (receiptUri && (!receiptCurrency.trim() || !Number(receiptAmount))) { setError('Confirm the receipt amount and currency before saving. Travino never guesses an unclear receipt.'); return; }
    if (!selectedTrip) return;
    setSaving(true); setError(''); Keyboard.dismiss();
    try {
      const savedReceiptPath = receiptUri ? (receiptPath || await uploadReceipt(receiptUri, selectedTrip.sharedTripId || selectedTrip.id, expense?.id)) : expense?.receipt_path || undefined;
      const input = { title, amount: Math.round(value * 100) / 100, currency, paidBy: selectedPayer.name, paidById: selectedPayer.id === currentUserId ? currentUserId : selectedPayer.id.startsWith('legacy:') ? undefined : selectedPayer.id, sharedBy: selectedShares.map((person) => person.name), sharedByIds: selectedShares.map((person) => person.id).filter((id) => !id.startsWith('legacy:')), receiptPath: savedReceiptPath, receiptCurrency: receiptCurrency.trim() || undefined, receiptAmount: receiptAmount ? Number(receiptAmount.replace(',', '.')) : undefined, receiptVendor: receiptVendor.trim() || undefined, receiptDate: receiptDate.trim() || undefined, receiptExtraction, conversionRate, conversionNote: conversionNote.trim() || undefined };
      const saved = expense ? await updateTripExpense(expense.id, input) : await createTripExpense({ tripId: selectedTrip.sharedTripId || selectedTrip.id, ...input });
      onSaved(saved);
    } catch (reason) { console.error('[Expenses] Could not save expense', reason); setError(reason instanceof Error ? reason.message : 'Could not save expense.'); }
    finally { setSaving(false); }
  };
  const remove = () => { if (!expense) return; Alert.alert('Delete expense?', 'This removes it for everyone in the trip.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: async () => { try { await deleteTripExpense(expense.id); onDeleted(expense.id); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not delete expense.'); } } }]); };
  return <Sheet visible title={expense ? 'Edit expense' : 'Add expense'} onClose={onClose}>
    <Field value={title} onChangeText={setTitle} placeholder="What was it?"/>
    <Text style={s.sheetLabel}>Amount ({currency})</Text><TextInput value={amount} onChangeText={setAmount} placeholder="0.00" placeholderTextColor={colors.muted} keyboardType="decimal-pad" style={s.amountInput}/>
    <Text style={s.sheetLabel}>Who paid?</Text><View style={s.choiceWrap}>{people.map((person) => <Pressable key={person.id} onPress={() => setPaidById(person.id)} style={[s.choice, paidById === person.id && s.choiceSelected]}><Text style={[s.choiceText, paidById === person.id && s.choiceTextSelected]}>{person.name}</Text></Pressable>)}</View>
    <Text style={s.sheetLabel}>Who shares the cost?</Text><View style={s.choiceWrap}>{people.map((person) => <Pressable key={person.id} onPress={() => toggleShare(person.id)} style={[s.choice, sharedByIds.includes(person.id) && s.choiceSelected]}><Ionicons name={sharedByIds.includes(person.id) ? 'checkmark-circle' : 'ellipse-outline'} size={16} color={sharedByIds.includes(person.id) ? colors.blue : colors.muted}/><Text style={[s.choiceText, sharedByIds.includes(person.id) && s.choiceTextSelected]}>{person.name}</Text></Pressable>)}</View>
    <View style={s.receiptDivider}/><Pressable accessibilityRole="button" onPress={() => scanReceipt('camera')} disabled={scanning} style={s.receiptButton}><Ionicons name="camera-outline" size={19} color={colors.blue}/><View style={{ flex: 1 }}><Text style={s.receiptTitle}>{scanning ? 'Reading receipt…' : 'Scan receipt'}</Text><Text style={s.receiptCopy}>Take a photo and we will prefill the total, currency and vendor</Text></View></Pressable><Pressable accessibilityRole="button" onPress={() => scanReceipt('library')} disabled={scanning} style={s.libraryButton}><Ionicons name="image-outline" size={18} color={colors.blue}/><Text style={s.libraryText}>Choose a receipt photo</Text></Pressable>{receiptUri && <Image source={{ uri: receiptUri }} style={s.receiptPreview}/>} {receiptUri && <><View style={s.receiptReadNote}><Ionicons name="sparkles-outline" size={16} color={colors.blue}/><Text style={s.receiptReadText}>{scanning ? 'Reading your receipt…' : 'Read from your receipt, please check'}</Text></View><Text style={s.sheetLabel}>Receipt currency</Text><TextInput value={receiptCurrency} onChangeText={(value) => setReceiptCurrency(value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3))} placeholder="Pick a currency if unclear" placeholderTextColor={colors.muted} style={s.amountInput}/><Text style={s.sheetLabel}>Receipt total</Text><TextInput value={receiptAmount} onChangeText={setReceiptAmount} placeholder="0.00" placeholderTextColor={colors.muted} keyboardType="decimal-pad" style={s.amountInput}/>{receiptVendor ? <Text style={s.receiptCopy}>Vendor: {receiptVendor}{receiptDate ? ` · ${receiptDate}` : ''}</Text> : null}<Pressable accessibilityRole="button" onPress={convertReceipt} disabled={converting} style={s.convertButton}><Text style={s.convertText}>{converting ? 'Getting exchange rate…' : `Convert to ${homeCurrency}`}</Text></Pressable><TextInput value={conversionNote} onChangeText={setConversionNote} placeholder={`Conversion shown here, e.g. ${receiptCurrency || 'USD'} 34 ≈ 370 ${homeCurrency}`} placeholderTextColor={colors.muted} style={s.amountInput}/><Text style={s.receiptCopy}>If the receipt currency is unclear, choose it before saving. Travino never guesses.</Text></>}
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
  page: { flex: 1, backgroundColor: colors.background }, content: { padding: 20, paddingTop: 64, paddingBottom: 42, gap: 4 }, header: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 20 }, back: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' }, eyebrow: { color: colors.muted, fontSize: 13 }, title: { color: colors.text, fontFamily: fonts.heading, fontSize: 36, lineHeight: 43 }, addCircle: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.blue }, errorBox: { padding: 12, borderRadius: 14, backgroundColor: '#FFF0F1', marginBottom: 12 }, error: { color: '#A4232B', fontSize: 14, lineHeight: 20 }, retry: { marginTop: 7, alignSelf: 'flex-start' }, retryText: { color: colors.pink, fontWeight: '700' }, card: { padding: 12 }, expenseRow: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border }, expenseIcon: { width: 38, height: 38, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.blueSoft }, rowBody: { flex: 1, minWidth: 0 }, rowTitle: { color: colors.text, fontSize: 16, fontWeight: '700' }, rowCopy: { color: colors.muted, fontSize: 13, marginTop: 3 }, amount: { color: colors.text, fontSize: 15, fontWeight: '800' }, muted: { color: colors.muted, fontSize: 15, lineHeight: 22, padding: 6 }, balanceRow: { minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border }, balanceValue: { fontSize: 13, fontWeight: '800' }, owed: { color: '#25885C' }, owes: { color: colors.pink }, settled: { color: colors.muted }, transfer: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 10 }, transferText: { color: colors.text, fontSize: 15, fontWeight: '700' }, sheetLabel: { color: colors.text, fontSize: 14, fontWeight: '800', marginTop: 14, marginBottom: 7 }, amountInput: { minHeight: 50, paddingHorizontal: 14, borderRadius: 14, borderWidth: 1, borderColor: colors.border, color: colors.text, fontSize: 18, backgroundColor: colors.surface }, choiceWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, choice: { minHeight: 38, paddingHorizontal: 12, borderRadius: 19, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, flexDirection: 'row', alignItems: 'center', gap: 6 }, choiceSelected: { borderColor: colors.blue, backgroundColor: colors.blueSoft }, choiceText: { color: colors.muted, fontSize: 14, fontWeight: '700' }, choiceTextSelected: { color: colors.blue }, receiptDivider: { height: 1, backgroundColor: colors.border, marginVertical: 16 }, receiptButton: { minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: '#CBE4FF', backgroundColor: '#F7FBFF' }, libraryButton: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, marginTop: 8 }, libraryText: { color: colors.text, fontSize: 14, fontWeight: '700' }, receiptTitle: { color: colors.text, fontWeight: '800', fontSize: 14 }, receiptCopy: { color: colors.muted, fontSize: 12, lineHeight: 17, marginTop: 2 }, receiptPreview: { width: '100%', height: 140, borderRadius: 14, marginTop: 10, backgroundColor: colors.surface }, receiptReadNote: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 10 }, receiptReadText: { color: colors.blue, fontSize: 13, fontWeight: '700' }, convertButton: { minHeight: 42, justifyContent: 'center', alignItems: 'center', borderRadius: 12, backgroundColor: colors.blueSoft, marginTop: 10 }, convertText: { color: colors.blue, fontWeight: '800' }, formError: { color: '#A4232B', fontSize: 14, lineHeight: 20, marginTop: 12 }, delete: { minHeight: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, marginTop: 10 }, deleteText: { color: colors.pink, fontWeight: '700' },
});
