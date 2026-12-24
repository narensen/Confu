-- Hosted Pro through Dodo Payments. Columns only; no new table.
--   role = 'pro'         a live subscription (or Pro given by the owner)
--   pro_until            paid up to here: an Exam Pass, or what's left of a
--                        cancelled subscription. Pro ends by itself after it.
--   dodo_customer_id     opens the student's billing page
--   dodo_subscription_id the subscription they have now
--   dodo_event_at        time of the last subscription event, so late ones are ignored
--   dodo_payment_ids     passes already counted, so a repeated webhook adds nothing
--
-- Students can read these on their own row but not change them: updates on
-- profiles are granted column by column (0004), and these aren't granted. The
-- webhook writes them with the service role key. Safe to re-run.

alter table public.profiles add column if not exists pro_until timestamptz;
alter table public.profiles add column if not exists dodo_customer_id text;
alter table public.profiles add column if not exists dodo_subscription_id text;
alter table public.profiles add column if not exists dodo_event_at timestamptz;
alter table public.profiles add column if not exists dodo_payment_ids text[] not null default '{}';

create index if not exists profiles_dodo_customer_idx on public.profiles (dodo_customer_id) where dodo_customer_id is not null;

notify pgrst, 'reload schema';
