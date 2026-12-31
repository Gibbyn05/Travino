import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...cors, 'Content-Type': 'application/json' },
});

const schema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    total_amount: { type: ['number', 'null'] },
    currency: { type: ['string', 'null'] },
    currency_confident: { type: 'boolean' },
    vendor_name: { type: ['string', 'null'] },
    receipt_date: { type: ['string', 'null'] },
  },
  required: ['total_amount', 'currency', 'currency_confident', 'vendor_name', 'receipt_date'],
};

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const authorization = request.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return json({ error: 'Sign in is required.' }, 401);
  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const openAiKey = Deno.env.get('OPENAI_API_KEY');
  if (!url || !anonKey || !serviceKey || !openAiKey) return json({ error: 'Receipt scan is not configured.' }, 500);

  let body: { receiptPath?: unknown; tripId?: unknown };
  try { body = await request.json(); } catch { return json({ error: 'Invalid JSON body.' }, 400); }
  const receiptPath = typeof body.receiptPath === 'string' ? body.receiptPath.trim() : '';
  const tripId = typeof body.tripId === 'string' ? body.tripId.trim() : '';
  if (!receiptPath || !tripId || receiptPath.includes('..') || receiptPath.startsWith('/')) return json({ error: 'A valid receipt and trip are required.' }, 400);

  const authClient = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authorization } },
  });
  const { data: userResult, error: authError } = await authClient.auth.getUser();
  if (authError || !userResult.user) return json({ error: 'Your session is no longer valid.' }, 401);
  const { data: canAccess, error: accessError } = await authClient.rpc('user_can_access_trip_expenses', { p_trip_id: tripId });
  if (accessError || canAccess !== true) return json({ error: 'You cannot scan receipts for this trip.' }, 403);
  if (!receiptPath.startsWith(`${userResult.user.id}/${tripId}/`)) return json({ error: 'Receipt path is not owned by this account.' }, 403);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: file, error: downloadError } = await admin.storage.from('trip-receipts').download(receiptPath);
  if (downloadError || !file) return json({ error: downloadError?.message || 'Could not read the receipt image.' }, 422);
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  const imageData = `data:image/jpeg;base64,${btoa(binary)}`;

  const model = Deno.env.get('OPENAI_RECEIPT_MODEL') || 'gpt-4.1-mini';
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${openAiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      temperature: 0,
      response_format: { type: 'json_schema', json_schema: { name: 'receipt_extraction', strict: true, schema } },
      messages: [{ role: 'system', content: 'Extract receipt fields. Return only the schema. Never guess a currency. Set currency to null and currency_confident to false when the currency symbol or code is unclear. Use an ISO date YYYY-MM-DD only when legible.' }, { role: 'user', content: [{ type: 'text', text: 'Read this receipt and extract the total amount, currency, vendor name and receipt date.' }, { type: 'image_url', image_url: { url: imageData, detail: 'low' } }] }],
    }),
  });
  if (!response.ok) return json({ error: 'The receipt reader is temporarily unavailable.' }, 502);
  const completion = await response.json();
  const raw = completion?.choices?.[0]?.message?.content;
  if (typeof raw !== 'string') return json({ error: 'The receipt reader returned no result.' }, 502);
  let extraction: Record<string, unknown>;
  try { extraction = JSON.parse(raw); } catch { return json({ error: 'The receipt reader returned invalid data.' }, 502); }
  const currency = typeof extraction.currency === 'string' && extraction.currency.length === 3 && extraction.currency_confident === true
    ? extraction.currency.toUpperCase() : null;
  const total = typeof extraction.total_amount === 'number' && Number.isFinite(extraction.total_amount) && extraction.total_amount > 0 ? extraction.total_amount : null;
  return json({
    extraction: {
      total_amount: total,
      currency,
      currency_confident: currency !== null,
      vendor_name: typeof extraction.vendor_name === 'string' ? extraction.vendor_name.trim().slice(0, 120) || null : null,
      receipt_date: typeof extraction.receipt_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(extraction.receipt_date) ? extraction.receipt_date : null,
    },
    raw_extraction: extraction,
  });
});
