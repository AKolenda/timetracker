-- TimeTracker — Full database setup
-- Run this once in your Supabase SQL Editor (or via the CLI)

-- ============================================================
-- Tables
-- ============================================================

create table if not exists clients (
  id text primary key default gen_random_uuid()::text,
  name text not null,
  email text not null default '',
  phone text not null default '',
  address text not null default '',
  color text not null default '#6366f1',
  invoice_email text not null default '',
  invoice_schedule_weeks int,
  last_invoice_sent timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists projects (
  id text primary key default gen_random_uuid()::text,
  client_id text not null references clients(id) on delete cascade,
  name text not null,
  rate numeric(12,2) not null default 0,
  currency text not null default 'USD',
  status text not null default 'active' check (status in ('active', 'completed', 'on-hold')),
  created_at timestamptz not null default now()
);

create table if not exists time_entries (
  id text primary key default gen_random_uuid()::text,
  project_id text not null references projects(id) on delete cascade,
  description text not null default '',
  start_time timestamptz not null,
  end_time timestamptz,
  duration int not null default 0,
  billable boolean not null default true,
  date date not null default current_date
);

create table if not exists expenses (
  id text primary key default gen_random_uuid()::text,
  project_id text not null references projects(id) on delete cascade,
  description text not null default '',
  amount numeric(12,2) not null default 0,
  category text not null default 'Other',
  date date not null default current_date,
  notes text not null default '',
  invoiced boolean not null default false
);

create table if not exists settings (
  id text primary key default 'default',
  business_name text not null default '',
  business_email text not null default '',
  business_phone text not null default '',
  business_address text not null default '',
  remittance_first_name text not null default '',
  remittance_last_name text not null default '',
  remittance_bank_name text not null default '',
  remittance_routing_number text not null default '',
  remittance_account_number text not null default '',
  remittance_notes text not null default '',
  invoice_prefix text not null default 'INV-',
  next_invoice_number int not null default 1001,
  payout_currency text not null default 'USD',
  payout_min_amount numeric(12,2) not null default 50,
  payout_notes text not null default '',
  agent_time_hosts jsonb not null default '[]'::jsonb
);

create table if not exists invoices (
  id text primary key default gen_random_uuid()::text,
  invoice_number text not null unique,
  client_id text not null references clients(id) on delete cascade,
  status text not null default 'draft' check (status in ('draft', 'sent', 'paid', 'overdue')),
  issue_date date not null default current_date,
  due_date date not null default (current_date + interval '30 days')::date,
  subtotal numeric(12,2) not null default 0,
  tax numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0,
  notes text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists invoice_line_items (
  id text primary key default gen_random_uuid()::text,
  invoice_id text not null references invoices(id) on delete cascade,
  description text not null default '',
  quantity numeric(10,2) not null default 0,
  unit_price numeric(12,2) not null default 0,
  amount numeric(12,2) not null default 0,
  type text not null default 'time' check (type in ('time', 'expense')),
  source_id text
);

-- Default settings row
insert into settings (id) values ('default') on conflict (id) do nothing;

-- ============================================================
-- Indexes
-- ============================================================

create index if not exists idx_projects_client_id on projects(client_id);
create index if not exists idx_time_entries_project_id on time_entries(project_id);
create index if not exists idx_time_entries_date on time_entries(date);
create index if not exists idx_expenses_project_id on expenses(project_id);
create index if not exists idx_expenses_date on expenses(date);
create index if not exists idx_expenses_invoiced on expenses(invoiced);
create index if not exists idx_invoices_client_id on invoices(client_id);
create index if not exists idx_invoice_line_items_invoice_id on invoice_line_items(invoice_id);

-- ============================================================
-- Row Level Security (open for single-user app)
-- ============================================================

alter table clients enable row level security;
alter table projects enable row level security;
alter table time_entries enable row level security;
alter table expenses enable row level security;
alter table settings enable row level security;
alter table invoices enable row level security;
alter table invoice_line_items enable row level security;

create policy "Allow all" on clients for all using (true) with check (true);
create policy "Allow all" on projects for all using (true) with check (true);
create policy "Allow all" on time_entries for all using (true) with check (true);
create policy "Allow all" on expenses for all using (true) with check (true);
create policy "Allow all" on settings for all using (true) with check (true);
create policy "Allow all" on invoices for all using (true) with check (true);
create policy "Allow all" on invoice_line_items for all using (true) with check (true);

-- Machine labels are user settings; chat provenance survives approval.
alter table public.settings add column if not exists agent_time_host_labels jsonb not null default '{}'::jsonb;
alter table public.time_entries add column if not exists agent_time_sources jsonb not null default '[]'::jsonb;

alter table public.settings add column if not exists agent_time_max_minutes integer check (agent_time_max_minutes between 1 and 1440);
-- Pending titles survive refreshes. Existing entries are not queued by this migration.
alter table public.time_entries add column if not exists agent_time_title_status text
  check (agent_time_title_status in ('pending', 'failed'));

-- Apply a background result only to the exact entry that requested it.
create or replace function public.finish_agent_time_title(
  entry_id text, expected_description text, expected_start timestamptz,
  expected_end timestamptz, expected_sources jsonb, new_title text, failed boolean
) returns boolean language plpgsql set search_path = public as $$
declare
  entry public.time_entries%rowtype;
begin
  select * into entry from public.time_entries where id = entry_id for update;
  if not found or entry.agent_time_title_status is distinct from 'pending' then return false; end if;
  if entry.description is distinct from expected_description
    or entry.start_time is distinct from expected_start
    or entry.end_time is distinct from expected_end
    or entry.agent_time_sources is distinct from expected_sources then return false; end if;
  if exists (select 1 from public.invoice_line_items where type = 'time' and source_id = entry_id) then
    update public.time_entries set agent_time_title_status = null where id = entry_id;
    return false;
  end if;
  update public.time_entries set
    description = coalesce(nullif(trim(new_title), ''), description),
    agent_time_title_status = case when failed then 'failed' else null end
  where id = entry_id;
  return true;
end;
$$;

-- Charge a share of tracked time, set per chat and stored on each entry for invoicing.
alter table public.time_entries add column if not exists bill_factor numeric(5,4) not null default 1
  check (bill_factor between 0 and 1);
alter table public.settings add column if not exists agent_time_chat_bill_factors jsonb not null default '{}'::jsonb;

-- Offer a second payment account (e.g. AUD) beside USD, and lock the conversion rate on each invoice when it is issued.
alter table public.settings add column if not exists secondary_remittance jsonb not null default '{}'::jsonb;
alter table public.clients add column if not exists show_secondary_currency boolean not null default false;
alter table public.invoices add column if not exists fx_currency text;
alter table public.invoices add column if not exists fx_rate numeric(18,8) check (fx_rate is null or fx_rate > 0);
alter table public.invoices add column if not exists fx_rate_date date;

-- 014: Agent Time folders linked to a project.
alter table public.projects add column if not exists agent_folders text[] not null default '{}';

-- 017: GST/HST number on invoices; non-resident clients are zero-rated; each invoice keeps what it was issued with.
alter table public.settings add column if not exists gst_number text not null default '';
alter table public.clients add column if not exists gst_zero_rated boolean not null default false;
alter table public.invoices add column if not exists gst_number text;
alter table public.invoices add column if not exists gst_zero_rated boolean not null default false;

-- 019: Refuse a second copy of a saved entry (same project, start and end).
create or replace function public.reject_duplicate_time_entry() returns trigger language plpgsql set search_path = public as $$
begin
  if new.end_time is null then return new; end if;
  perform pg_advisory_xact_lock(hashtext('time_entries:' || new.project_id));
  if exists (select 1 from public.time_entries where project_id = new.project_id and start_time = new.start_time and end_time = new.end_time) then
    raise exception 'This time is already saved' using errcode = '23505';
  end if;
  return new;
end;
$$;

drop trigger if exists reject_duplicate_time_entry on public.time_entries;
create trigger reject_duplicate_time_entry before insert on public.time_entries
  for each row execute function public.reject_duplicate_time_entry();

-- 021: Limit what one invoice bills a client. Null means no limit.
alter table public.clients add column if not exists invoice_cap numeric(12,2) check (invoice_cap is null or invoice_cap > 0);
alter table public.clients add column if not exists invoice_cap_currency text;
alter table public.clients add column if not exists invoice_min_line_hours numeric(5,2)
  check (invoice_min_line_hours is null or invoice_min_line_hours > 0);

-- 022: A limit only carries over work done after this time.
alter table public.clients add column if not exists invoice_cap_from timestamptz;
