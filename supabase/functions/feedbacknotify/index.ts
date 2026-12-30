import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

// Comma-separated addresses. Kept in a secret because this repository is public.
const RECIPIENTS = (Deno.env.get('FEEDBACK_NOTIFY_TO') || '').split(',').map((address) => address.trim()).filter(Boolean);
const FROM = 'Travino <noreply@travino.site>';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...cors, 'Content-Type': 'application/json' },
});

const errorRef = () => `feedback_email_${crypto.randomUUID()}`;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Body = {
  submissionId?: unknown;
  type?: unknown;
  title?: unknown;
  description?: unknown;
};

type Submission = {
  status?: string;
  saved?: boolean;
  feedback_id?: string;
  emailed?: boolean;
  emailed_at?: string | null;
};

function text(value: unknown, max: number) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, max) : '';
}

function description(value: unknown) {
  return typeof value === 'string' ? value.trim().slice(0, 5000) : '';
}

async function sendEmail(apiKey: string, submission: { submissionId: string; type: 'problem' | 'feature'; title: string; description: string; userId: string }) {
  const label = submission.type === 'problem' ? 'Problem report' : 'Feature suggestion';
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      // Resend's idempotency key closes the concurrent retry window between
      // saving the row and recording emailed_at.
      'Idempotency-Key': submission.submissionId,
    },
    body: JSON.stringify({
      from: FROM,
      to: RECIPIENTS,
      subject: `Travino feedback: ${submission.type}`,
      text: [
        label,
        `Title: ${submission.title}`,
        '',
        submission.description,
        '',
        `Submitted by account: ${submission.userId}`,
        `Submitted at: ${new Date().toISOString()}`,
      ].join('\n'),
    }),
  });
  if (!response.ok) throw new Error(`Resend returned ${response.status}`);
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json({ code: 'method_not_allowed', message: 'Method not allowed' }, 405);

  const authorization = request.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return json({ code: 'unauthorized', message: 'Please sign in and try again.' }, 401);

  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anonKey || !serviceKey) {
    console.error('[feedbacknotify] Supabase function secrets are not configured');
    return json({ code: 'configuration_error', message: 'Feedback is temporarily unavailable.' }, 500);
  }

  const caller = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authorization } },
  });
  const { data: userResult, error: userError } = await caller.auth.getUser();
  if (userError || !userResult.user) return json({ code: 'unauthorized', message: 'Please sign in and try again.' }, 401);

  let body: Body;
  try { body = await request.json(); } catch { return json({ code: 'invalid_json', message: 'The feedback could not be read.' }, 400); }
  const submissionId = text(body.submissionId, 80);
  const type = text(body.type, 20);
  const title = text(body.title, 120);
  const bodyDescription = description(body.description).slice(0, 2000);
  if (!uuidPattern.test(submissionId) || !['problem', 'feature'].includes(type) || !title || !bodyDescription) {
    return json({ code: 'invalid_feedback', message: 'Add a title and description, then try again.' }, 400);
  }

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: rawSubmission, error: submissionError } = await admin.rpc('submit_feedback', {
    p_user_id: userResult.user.id,
    p_submission_id: submissionId,
    p_type: type,
    p_title: title,
    p_description: bodyDescription,
  });
  if (submissionError) {
    console.error('[feedbacknotify] feedback save failed', { code: submissionError.code, message: submissionError.message });
    return json({ code: 'save_failed', message: 'Could not save your feedback. Please try again.' }, 500);
  }

  const submission = (Array.isArray(rawSubmission) ? rawSubmission[0] : rawSubmission) as Submission | null;
  if (!submission?.saved || !submission.feedback_id) {
    if (submission?.status === 'rate_limited') return json({ code: 'rate_limited', message: 'You have sent a few messages recently. Please try again in an hour.' }, 429);
    if (submission?.status === 'conflict') return json({ code: 'submission_conflict', message: 'This feedback draft changed. Please try again.' }, 409);
    return json({ code: 'save_failed', message: 'Could not save your feedback. Please try again.' }, 500);
  }
  if (submission.emailed) return json({ ok: true, saved: true, emailed: true, duplicate: true });

  const apiKey = Deno.env.get('RESEND_API_KEY');
  if (!apiKey || !RECIPIENTS.length) {
    const ref = errorRef();
    console.error('[feedbacknotify] RESEND_API_KEY or FEEDBACK_NOTIFY_TO is not configured', ref);
    return json({ ok: true, saved: true, emailed: false, notificationErrorRef: ref });
  }

  try {
    await sendEmail(apiKey, { submissionId, type: type as 'problem' | 'feature', title, description: bodyDescription, userId: userResult.user.id });
  } catch (error) {
    const ref = errorRef();
    console.error('[feedbacknotify] Resend delivery failed', { ref, error: error instanceof Error ? error.message : 'unknown error' });
    return json({ ok: true, saved: true, emailed: false, notificationErrorRef: ref });
  }

  const emailedAt = new Date().toISOString();
  const { error: markError } = await admin.from('feedback').update({ emailed_at: emailedAt }).eq('id', submission.feedback_id).is('emailed_at', null);
  if (markError) {
    const ref = errorRef();
    console.error('[feedbacknotify] Could not record notification status', { ref, code: markError.code, message: markError.message });
    return json({ ok: true, saved: true, emailed: false, notificationErrorRef: ref });
  }
  return json({ ok: true, saved: true, emailed: true });
});
