-- A limit only carries over work done after this time: the last invoice sent before it was turned on.
-- Older unbilled time stays unbilled unless it is added to an invoice by hand.
alter table public.clients add column if not exists invoice_cap_from timestamptz;
