# Database Setup

`supabase/migrations/` contains the SQL migrations in order (`0001` through `0042`, except `0022` to `0025`, which aren't in this repository yet). Together they create the tables, RLS policies, full-text search functions, sign-up profile trigger, and the private `documents` storage bucket.

## Apply all migrations at once

With your database connection string from **Supabase → Project Settings → Database**:

```bash
for f in supabase/migrations/*.sql; do
  echo "Applying $f..."
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$f"
done
```

Or paste them in order inside the Supabase SQL Editor.

The migrations run without `0022` to `0025`, but study packs, starting a session from a template, roadmaps, study rooms and the monthly recap need them.

## Email templates

The HTML files in `supabase/email-templates/` are ready to paste into **Supabase → Authentication → Emails** for branded confirmation, password reset, and magic-link emails.
