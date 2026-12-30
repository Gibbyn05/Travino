import test from 'node:test';
import assert from 'node:assert/strict';

async function loadCore() {
  const source = await import('node:fs/promises').then((fs) => fs.readFile(new URL('../supabase/functions/support-email-forward/core.ts', import.meta.url), 'utf8'));
  const ts = await import('typescript');
  const transpiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const moduleUrl = `data:text/javascript,${encodeURIComponent(transpiled)}`;
  return import(moduleUrl);
}

test('support forwarding core accepts only the public support recipient', async () => {
  const core = await loadCore();
  assert.equal(core.isSupportRecipient(['Support <support@travino.site>']), true);
  assert.equal(core.isSupportRecipient(['other@example.com']), false);
});

test('support forwarding preserves reply address, content and attachment', async () => {
  const core = await loadCore();
  const message = core.buildForwardMessage({ id: 'received-1', from: 'Sender <sender@example.com>', subject: 'Question', html: '<p><img src="cid:image-1"></p>', message_id: '<original@example.com>' }, 'private-destination@example.com', [{ filename: 'photo.png', content: 'aGVsbG8=', content_type: 'image/png', content_id: 'image-1' }]);
  assert.deepEqual(message.to, ['private-destination@example.com']);
  assert.deepEqual(message.reply_to, ['sender@example.com']);
  assert.equal(message.html, '<p><img src="cid:image-1"></p>');
  assert.equal(message.attachments[0].filename, 'photo.png');
  assert.equal(message.attachments[0].content_id, 'image-1');
  assert.equal(message.headers['In-Reply-To'], '<original@example.com>');
});

test('support forwarding recognizes its own marker without blocking Gmail senders', async () => {
  const core = await loadCore();
  assert.equal(core.hasForwardMarker({ headers: { 'X-Travino-Forwarded-Email-Id': 'received-1' } }), true);
  assert.equal(core.hasForwardMarker({ headers: { From: 'mailbox-owner@example.com' } }), false);
});

test('support webhook signature verification uses the raw body and rejects stale or altered payloads', async () => {
  const core = await loadCore();
  const secretBytes = new TextEncoder().encode('local-secret');
  const secret = `whsec_${btoa(String.fromCharCode(...secretBytes))}`;
  const raw = JSON.stringify({ type: 'email.received' });
  const timestamp = Math.floor(Date.now() / 1000);
  const key = await crypto.subtle.importKey('raw', secretBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signed = new TextEncoder().encode(`msg-1.${timestamp}.${raw}`);
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, signed));
  const signature = btoa(String.fromCharCode(...digest));
  const headers = new Headers({ 'svix-id': 'msg-1', 'svix-timestamp': String(timestamp), 'svix-signature': `v1,${signature}` });
  assert.equal(await core.verifyResendSignature(raw, headers, secret), true);
  assert.equal(await core.verifyResendSignature(raw + ' ', headers, secret), false);
  assert.equal(await core.verifyResendSignature(raw, headers, secret, Date.now() - 10 * 60 * 1000), false);
});

test('support forwarding distinguishes an idempotent race from an invalid idempotency request', async () => {
  const core = await loadCore();
  assert.equal(core.providerOutcomeIsUncertain(409, 'concurrent_idempotent_requests'), true);
  assert.equal(core.providerOutcomeIsUncertain(409, 'invalid_idempotent_request'), false);
  assert.equal(core.providerOutcomeIsUncertain(503, 'temporary_failure'), true);
});
