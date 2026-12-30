# Friend activity push notifications

Deploy after applying the migration:

```sh
npx supabase db push
WEBHOOK_SECRET="$(openssl rand -hex 32)"
npx supabase secrets set FRIEND_ACTIVITY_WEBHOOK_SECRET="$WEBHOOK_SECRET"
npx supabase functions deploy friend-activity-notifications --no-verify-jwt
```

Create a Supabase Database Webhook for `public.notification_events`, `INSERT`
only, with this URL:

`https://<project-ref>.supabase.co/functions/v1/friend-activity-notifications`

Add the header `x-travino-webhook-secret: <the WEBHOOK_SECRET value>`. The
webhook payload is the normal `{ type, table, schema, record, old_record }`
insert payload. Keep `WEBHOOK_SECRET` out of the app and source repository.
