import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  buildForwardMessage,
  bytesToBase64,
  hasForwardMarker,
  isSupportRecipient,
  providerOutcomeIsUncertain,
  sanitizeProviderError,
  type ForwardAttachment,
  type ReceivedAttachment,
  type ReceivedEmail,
  verifyResendSignature,
} from './core.ts';

const RESEND_API = Deno.env.get('RESEND_API_BASE_URL') || 'https://api.resend.com';
const RESEND_IDEMPOTENCY_WINDOW_MS = 24 * 60 * 60 * 1000;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' },
});

function safeLog(status: string, emailId: string, details?: Record<string, unknown>) {
  console.info('support_email_forward', { status, emailId, ...details });
}

function providerUrl(path: string) { return `${RESEND_API}${path}`; }

async function resendRequest(path: string, apiKey: string, init: RequestInit = {}, timeoutMs = 15_000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const target = path.startsWith('http://') || path.startsWith('https://') ? path : providerUrl(path);
    return await fetch(target, {
      ...init,
      signal: controller.signal,
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json', ...(init.headers || {}) },
    });
  } finally { clearTimeout(timer); }
}

async function providerJson(path: string, apiKey: string): Promise<Record<string, unknown>> {
  const response = await resendRequest(path, apiKey);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(`Resend request failed with status ${response.status}`) as Error & { provider?: { code: string; status: number } };
    error.provider = sanitizeProviderError(response.status, body);
    throw error;
  }
  return body as Record<string, unknown>;
}

function attachmentsFrom(value: unknown): ReceivedAttachment[] {
  return Array.isArray(value) ? value.filter((item): item is ReceivedAttachment => Boolean(item && typeof item === 'object')) : [];
}

async function loadAttachments(emailId: string, apiKey: string, supplied: ReceivedAttachment[]): Promise<ForwardAttachment[]> {
  const listed = await providerJson(`/emails/receiving/${encodeURIComponent(emailId)}/attachments`, apiKey);
  const items = attachmentsFrom(listed.data || listed.attachments || supplied);
  const result: ForwardAttachment[] = [];
  for (const item of items) {
    const filename = typeof item.filename === 'string' && item.filename ? item.filename.slice(0, 255) : 'attachment';
    if (typeof item.content === 'string' && item.content) {
      result.push({ filename, content: item.content,
        ...(item.content_type ? { content_type: item.content_type } : {}),
        ...(item.content_id ? { content_id: item.content_id } : {}) });
      continue;
    }
    if (!item.download_url) continue;
    const response = await resendRequest(item.download_url.startsWith('http') ? item.download_url.replace(RESEND_API, '') : item.download_url, apiKey);
    if (!response.ok) throw new Error(`Attachment download failed with status ${response.status}`);
    result.push({ filename, content: bytesToBase64(await response.arrayBuffer()),
      ...(item.content_type ? { content_type: item.content_type } : {}),
      ...(item.content_id ? { content_id: item.content_id } : {}) });
  }
  return result;
}

type DeliveryRow = { status: string; updated_at?: string | null; attempt_count?: number | null };

async function claim(admin: ReturnType<typeof createClient>, emailId: string, messageId: string | null) {
  const inserted = await admin.from('support_email_deliveries').insert({ resend_email_id: emailId, inbound_message_id: messageId }).select('status,updated_at,attempt_count').maybeSingle();
  if (!inserted.error && inserted.data) return { kind: 'claimed' as const, row: inserted.data as DeliveryRow };
  if (inserted.error?.code !== '23505') throw new Error('Could not claim support email delivery.');
  const existing = await admin.from('support_email_deliveries').select('status,updated_at,attempt_count').eq('resend_email_id', emailId).maybeSingle();
  if (existing.error) throw new Error('Could not inspect support email delivery.');
  if (existing.data?.status === 'forwarded' || existing.data?.status === 'ignored') return { kind: existing.data.status as 'forwarded' | 'ignored', row: existing.data as DeliveryRow };
  const staleCutoff = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const processingIsStale = existing.data?.status === 'processing' && typeof existing.data.updated_at === 'string' && existing.data.updated_at < staleCutoff;
  const claimAgeMs = typeof existing.data?.updated_at === 'string' ? Date.now() - Date.parse(existing.data.updated_at) : 0;
  const idempotencyExpired = claimAgeMs > RESEND_IDEMPOTENCY_WINDOW_MS;
  if (existing.data?.status === 'uncertain' && idempotencyExpired) return { kind: 'manual_recovery' as const, row: existing.data as DeliveryRow };
  if (processingIsStale && idempotencyExpired) {
    await admin.from('support_email_deliveries').update({ status: 'uncertain', last_error_code: 'stale_claim_idempotency_expired', updated_at: new Date().toISOString() }).eq('resend_email_id', emailId).eq('status', 'processing');
    return { kind: 'manual_recovery' as const, row: existing.data as DeliveryRow };
  }
  if (existing.data?.status === 'processing' && !processingIsStale) return { kind: 'in_progress' as const, row: existing.data as DeliveryRow };
  const values = { status: 'processing', attempt_count: Number(existing.data?.attempt_count || 0) + 1, updated_at: new Date().toISOString(), last_error_code: null, last_error_status: null };
  const retryable = await admin.from('support_email_deliveries').update(values).eq('resend_email_id', emailId).in('status', ['failed', 'uncertain']).select('status,updated_at,attempt_count').maybeSingle();
  if (retryable.error) throw new Error('Could not reclaim support email delivery.');
  if (retryable.data) return { kind: 'claimed' as const, row: retryable.data as DeliveryRow };
  const staleProcessing = await admin.from('support_email_deliveries').update(values).eq('resend_email_id', emailId).eq('status', 'processing').lt('updated_at', staleCutoff).select('status,updated_at,attempt_count').maybeSingle();
  if (staleProcessing.error) throw new Error('Could not reclaim stale support email delivery.');
  return staleProcessing.data ? { kind: 'claimed' as const, row: staleProcessing.data as DeliveryRow } : { kind: 'in_progress' as const, row: existing.data as DeliveryRow };
}

async function mark(admin: ReturnType<typeof createClient>, emailId: string, values: Record<string, unknown>) {
  await admin.from('support_email_deliveries').update({ ...values, updated_at: new Date().toISOString() }).eq('resend_email_id', emailId);
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  const rawBody = await request.text();
  const signatureSecret = Deno.env.get('RESEND_WEBHOOK_SIGNING_SECRET');
  if (!signatureSecret || !(await verifyResendSignature(rawBody, request.headers, signatureSecret))) return json({ error: 'Invalid webhook signature.' }, 401);

  let event: { type?: string; data?: { email_id?: string; message_id?: string | null; to?: string[] | string | null } };
  try { event = JSON.parse(rawBody); } catch { return json({ error: 'Invalid JSON body.' }, 400); }
  if (event.type !== 'email.received') return json({ ok: true, ignored: 'event_type' });
  if (!event.data?.email_id) return json({ error: 'Missing received email id.' }, 400);
  const emailId = event.data.email_id;
  if (!isSupportRecipient(event.data.to)) return json({ ok: true, ignored: 'recipient' });

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const apiKey = Deno.env.get('RESEND_API_KEY');
  const destination = Deno.env.get('SUPPORT_FORWARD_TO');
  if (!supabaseUrl || !serviceKey || !apiKey || !destination) return json({ error: 'Forwarding is not configured.' }, 500);
  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  let claimResult: Awaited<ReturnType<typeof claim>>;
  try { claimResult = await claim(admin, emailId, event.data.message_id || null); } catch { return json({ error: 'Could not claim delivery.' }, 500); }
  if (claimResult.kind === 'forwarded' || claimResult.kind === 'ignored') return json({ ok: true, status: claimResult.kind });
  if (claimResult.kind === 'in_progress') return json({ ok: false, status: 'in_progress', retryable: true }, 503);
  if (claimResult.kind === 'manual_recovery') return json({ ok: false, status: 'uncertain', manualRecovery: true });

  let sendStarted = false;
  try {
    const email = (await providerJson(`/emails/receiving/${encodeURIComponent(emailId)}`, apiKey)) as unknown as ReceivedEmail;
    if (!isSupportRecipient(email.to || event.data.to) || hasForwardMarker(email)) {
      await mark(admin, emailId, { status: 'ignored' });
      safeLog('ignored', emailId, { reason: hasForwardMarker(email) ? 'forward_loop' : 'recipient' });
      return json({ ok: true, status: 'ignored' });
    }
    const attachments = await loadAttachments(emailId, apiKey, email.attachments || []);
    const message = buildForwardMessage({ ...email, id: emailId }, destination, attachments);
    sendStarted = true;
    const response = await resendRequest('/emails', apiKey, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `support-forward/${emailId}` }, body: JSON.stringify(message) });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const provider = sanitizeProviderError(response.status, body);
      const uncertain = providerOutcomeIsUncertain(provider.status, provider.code);
      await mark(admin, emailId, { status: uncertain ? 'uncertain' : 'failed', last_error_code: provider.code, last_error_status: provider.status });
      safeLog(uncertain ? 'uncertain' : 'failed', emailId, { providerStatus: provider.status, providerCode: provider.code });
      return uncertain
        ? json({ error: 'Forwarding outcome is uncertain; retrying is safe.' }, 503)
        : json({ ok: false, status: 'failed', manualRecovery: true });
    }
    const forwardedEmailId = typeof body.id === 'string' ? body.id : null;
    await mark(admin, emailId, { status: 'forwarded', forwarded_email_id: forwardedEmailId, forwarded_at: new Date().toISOString() });
    safeLog('forwarded', emailId);
    return json({ ok: true, status: 'forwarded' });
  } catch (error) {
    const uncertain = sendStarted || (error instanceof DOMException && error.name === 'AbortError');
    await mark(admin, emailId, { status: uncertain ? 'uncertain' : 'failed', last_error_code: uncertain ? 'provider_timeout' : 'provider_request_failed' });
    safeLog(uncertain ? 'uncertain' : 'failed', emailId, { reason: uncertain ? 'provider_timeout' : 'provider_request_failed' });
    return uncertain
      ? json({ error: 'Forwarding outcome is uncertain; retrying is safe.' }, 503)
      : json({ ok: false, status: 'failed', manualRecovery: true });
  }
});
