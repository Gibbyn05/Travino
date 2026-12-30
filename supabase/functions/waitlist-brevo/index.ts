const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...cors, 'Content-Type': 'application/json' },
});

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const apiKey = Deno.env.get('BREVO_API_KEY');
  if (!apiKey) {
    console.error('[Waitlist/Brevo] BREVO_API_KEY is not configured');
    return json({ ok: true, brevoSynced: false });
  }

  let body: { email?: unknown; firstName?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const firstName = typeof body.firstName === 'string' ? body.firstName.trim().replace(/\s+/g, ' ').slice(0, 80) : '';
  if (!email || !/^\S+@\S+\.\S+$/.test(email)) return json({ error: 'A valid email address is required.' }, 400);

  try {
    const response = await fetch('https://api.brevo.com/v3/contacts', {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'api-key': apiKey,
      },
      body: JSON.stringify({
        email,
        ...(firstName ? { attributes: { FNAME: firstName } } : {}),
        listIds: [3],
        updateEnabled: true,
      }),
    });

    if (!response.ok) {
      console.error('[Waitlist/Brevo] Contact sync failed', { status: response.status, statusText: response.statusText });
      return json({ ok: true, brevoSynced: false });
    }

    return json({ ok: true, brevoSynced: true });
  } catch (error) {
    console.error('[Waitlist/Brevo] Contact sync failed', error);
    return json({ ok: true, brevoSynced: false });
  }
});
