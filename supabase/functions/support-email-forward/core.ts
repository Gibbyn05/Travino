export const SUPPORT_RECIPIENT = 'support@travino.site';
export const WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS = 5 * 60;

export type ReceivedAttachment = {
  id?: string;
  filename?: string | null;
  content_type?: string | null;
  content_disposition?: string | null;
  content_id?: string | null;
  download_url?: string | null;
  content?: string | null;
};

export type ReceivedEmail = {
  id: string;
  from?: string | null;
  to?: string[] | string | null;
  subject?: string | null;
  html?: string | null;
  text?: string | null;
  message_id?: string | null;
  headers?: Record<string, string | string[] | undefined> | Array<{ name?: string; value?: string }> | null;
  attachments?: ReceivedAttachment[] | null;
};

export type ForwardAttachment = {
  filename: string;
  content: string;
  content_type?: string;
  content_id?: string;
};

export type ForwardMessage = {
  from: string;
  to: string[];
  subject: string;
  html?: string;
  text?: string;
  reply_to?: string[];
  headers: Record<string, string>;
  attachments: ForwardAttachment[];
};

export function normalizeAddress(value: unknown): string {
  if (typeof value !== 'string') return '';
  const match = value.match(/<([^>]+)>/);
  return (match?.[1] || value).trim().toLowerCase();
}

export function addresses(value: ReceivedEmail['to']): string[] {
  if (Array.isArray(value)) return value.map(normalizeAddress).filter(Boolean);
  return typeof value === 'string' ? [normalizeAddress(value)].filter(Boolean) : [];
}

export function isSupportRecipient(value: ReceivedEmail['to']): boolean {
  return addresses(value).includes(SUPPORT_RECIPIENT);
}

export function senderAddress(value: unknown): string {
  return normalizeAddress(value);
}

export function hasForwardMarker(email: Pick<ReceivedEmail, 'headers'>): boolean {
  const headers = email.headers;
  if (!headers) return false;
  if (Array.isArray(headers)) {
    return headers.some((header) => header.name?.toLowerCase() === 'x-travino-forwarded-email-id' && Boolean(header.value));
  }
  return Object.entries(headers).some(([name, value]) => name.toLowerCase() === 'x-travino-forwarded-email-id' && Boolean(value));
}

export function buildForwardMessage(email: ReceivedEmail, destination: string, attachments: ForwardAttachment[]): ForwardMessage {
  const subject = (email.subject || '(no subject)').trim();
  const replyTo = senderAddress(email.from);
  const body: ForwardMessage = {
    from: 'Travino Support <support@travino.site>',
    to: [destination],
    subject: `[Travino support] ${subject}`.slice(0, 998),
    headers: {
      'X-Travino-Forwarded-Email-Id': email.id,
      ...(email.message_id ? { 'In-Reply-To': email.message_id, References: email.message_id } : {}),
    },
    attachments,
  };
  if (replyTo) body.reply_to = [replyTo];
  if (typeof email.html === 'string' && email.html.length) body.html = email.html;
  if (typeof email.text === 'string' && email.text.length) body.text = email.text;
  if (!body.html && !body.text) body.text = 'The received message did not include a text body.';
  return body;
}

export function sanitizeProviderError(status: number, body: unknown): { code: string; status: number } {
  const raw = typeof body === 'object' && body && 'name' in body && typeof body.name === 'string'
    ? body.name
    : `resend_http_${status}`;
  return { code: raw.toLowerCase().replace(/[^a-z0-9_:-]/g, '').slice(0, 80) || `resend_http_${status}`, status };
}

export function providerOutcomeIsUncertain(status: number, code: string): boolean {
  return status >= 500 || code === 'concurrent_idempotent_requests';
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export async function verifyResendSignature(rawBody: string, headers: Headers, secret: string, now = Date.now()): Promise<boolean> {
  const id = headers.get('svix-id');
  const timestamp = headers.get('svix-timestamp');
  const signatureHeader = headers.get('svix-signature');
  if (!id || !timestamp || !signatureHeader) return false;
  const timestampSeconds = Number(timestamp);
  if (!Number.isFinite(timestampSeconds) || Math.abs(now / 1000 - timestampSeconds) > WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS) return false;
  const secretValue = secret.startsWith('whsec_') ? secret.slice(6) : secret;
  let secretBytes: Uint8Array;
  try { secretBytes = base64ToBytes(secretValue); } catch { return false; }
  const key = await crypto.subtle.importKey('raw', secretBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  const signed = new TextEncoder().encode(`${id}.${timestamp}.${rawBody}`);
  for (const item of signatureHeader.split(/\s+/)) {
    if (!item.startsWith('v1,')) continue;
    try {
      if (await crypto.subtle.verify('HMAC', key, base64ToBytes(item.slice(3)), signed)) return true;
    } catch {
      // Ignore malformed alternate signatures and continue checking valid ones.
    }
  }
  return false;
}

export function bytesToBase64(bytes: ArrayBuffer): string {
  const values = new Uint8Array(bytes);
  let output = '';
  const chunk = 0x8000;
  for (let index = 0; index < values.length; index += chunk) {
    output += String.fromCharCode(...values.subarray(index, index + chunk));
  }
  return btoa(output);
}
