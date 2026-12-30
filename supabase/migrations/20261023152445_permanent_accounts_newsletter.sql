-- Apply this migration in Supabase after review. It only adds optional
-- newsletter-consent fields and does not enroll existing users.
alter table public.profiles
  add column if not exists newsletter_opt_in boolean not null default false,
  add column if not exists newsletter_consent_wording text,
  add column if not exists newsletter_consent_at timestamptz,
  add column if not exists newsletter_consent_source text;

-- Existing profile owner UPDATE policies already protect these columns. This
-- check prevents an opted-in row without an auditable consent record.
alter table public.profiles
  drop constraint if exists profiles_newsletter_consent_check;
alter table public.profiles
  add constraint profiles_newsletter_consent_check check (
    newsletter_opt_in = false
    or (newsletter_consent_wording is not null and newsletter_consent_at is not null and newsletter_consent_source is not null)
  );
