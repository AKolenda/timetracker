-- Email clients about unpaid invoices: a first reminder some days after an invoice goes out,
-- then a follow-up every few days until it is marked paid. Off until turned on in Settings.
alter table public.settings add column if not exists payment_reminders_enabled boolean not null default false;
alter table public.settings add column if not exists payment_reminder_first_days integer not null default 7
  check (payment_reminder_first_days between 1 and 365);
alter table public.settings add column if not exists payment_reminder_repeat_days integer not null default 3
  check (payment_reminder_repeat_days between 1 and 365);
alter table public.settings add column if not exists payment_reminder_subject text not null default '';
alter table public.settings add column if not exists payment_reminder_message text not null default '';

-- When each invoice was last included in a reminder, and how many it has been in.
alter table public.invoices add column if not exists last_reminder_at timestamptz;
alter table public.invoices add column if not exists reminder_count integer not null default 0;
