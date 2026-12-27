-- Limit what one invoice bills a client: a most-per-invoice amount in a chosen currency, and a
-- shortest time line that smaller pieces of work are joined up to. Null means no limit.
alter table public.clients add column if not exists invoice_cap numeric(12,2) check (invoice_cap is null or invoice_cap > 0);
alter table public.clients add column if not exists invoice_cap_currency text;
alter table public.clients add column if not exists invoice_min_line_hours numeric(5,2)
  check (invoice_min_line_hours is null or invoice_min_line_hours > 0);
