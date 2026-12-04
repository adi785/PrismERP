-- Prism Bank Intelligence: owner-scoped bank statement import and reconciliation.
-- This migration is additive. It does not modify vouchers, ledgers, balances, or production data.
-- The current application resolves company ownership through companies.owner_id.
-- If the application adopts a company-membership table later, extend these policies deliberately.

create table if not exists public.bank_accounts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  ledger_id uuid not null references public.ledgers(id) on delete restrict,
  bank_name text not null check (length(trim(bank_name)) between 1 and 100),
  account_name text not null check (length(trim(account_name)) between 1 and 100),
  account_last4 text not null default '' check (account_last4 = '' or account_last4 ~ '^[0-9]{4}$'),
  currency_code text not null default 'INR' check (currency_code ~ '^[A-Z]{3}$'),
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  unique (company_id, ledger_id),
  unique (id, company_id)
);

create table if not exists public.bank_statements (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  bank_account_id uuid not null,
  file_name text not null check (length(trim(file_name)) between 1 and 160),
  file_sha256 text not null check (file_sha256 ~ '^[a-f0-9]{64}$'),
  period_start date not null,
  period_end date not null,
  imported_row_count integer not null check (imported_row_count between 1 and 10000),
  imported_by uuid not null default auth.uid(),
  imported_at timestamptz not null default now(),
  check (period_start <= period_end),
  unique (bank_account_id, file_sha256),
  unique (id, company_id),
  foreign key (bank_account_id, company_id)
    references public.bank_accounts(id, company_id) on delete cascade
);

create table if not exists public.bank_statement_lines (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  statement_id uuid not null,
  transaction_date date not null,
  description text not null default '' check (length(description) <= 500),
  reference text not null default '' check (length(reference) <= 200),
  amount numeric(18,2) not null check (amount > 0),
  direction text not null check (direction in ('debit', 'credit')),
  row_number integer not null check (row_number > 0),
  match_status text not null default 'unmatched' check (match_status in ('unmatched', 'matched')),
  matched_voucher_id uuid references public.vouchers(id) on delete set null,
  matched_at timestamptz,
  matched_by uuid,
  check ((match_status = 'matched') = (matched_voucher_id is not null)),
  unique (statement_id, row_number),
  foreign key (statement_id, company_id)
    references public.bank_statements(id, company_id) on delete cascade
);

create index if not exists bank_accounts_company_idx
  on public.bank_accounts(company_id);
create index if not exists bank_statements_account_period_idx
  on public.bank_statements(company_id, bank_account_id, period_end desc);
create index if not exists bank_statement_lines_statement_date_idx
  on public.bank_statement_lines(company_id, statement_id, transaction_date);
create unique index if not exists bank_statement_lines_one_voucher_match
  on public.bank_statement_lines(company_id, matched_voucher_id)
  where matched_voucher_id is not null;

create or replace function public.validate_bank_account_ledger_company()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if not exists (
    select 1 from public.ledgers l
    where l.id = new.ledger_id and l.company_id = new.company_id and l.type = 'Asset'
  ) then
    raise exception 'The selected bank ledger must be an Asset ledger belonging to the same company.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists bank_accounts_validate_ledger_company on public.bank_accounts;
create trigger bank_accounts_validate_ledger_company
before insert or update of ledger_id, company_id on public.bank_accounts
for each row execute function public.validate_bank_account_ledger_company();

create or replace function public.validate_bank_statement_line_match()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_ledger_id uuid;
  v_match_exists boolean;
begin
  if new.matched_voucher_id is null then
    if new.match_status <> 'unmatched' then
      raise exception 'An unmatched bank line cannot have matched status.' using errcode = '23514';
    end if;
    new.matched_at := null;
    new.matched_by := null;
    return new;
  end if;

  if new.match_status <> 'matched' then
    raise exception 'A linked bank line must have matched status.' using errcode = '23514';
  end if;

  select a.ledger_id into v_ledger_id
  from public.bank_statements s
  join public.bank_accounts a on a.id = s.bank_account_id and a.company_id = s.company_id
  where s.id = new.statement_id and s.company_id = new.company_id;

  if v_ledger_id is null then
    raise exception 'Bank statement account was not found for this company.' using errcode = '23503';
  end if;

  select exists (
    select 1
    from public.vouchers v
    join public.voucher_entries e on e.voucher_id = v.id
    where v.id = new.matched_voucher_id
      and v.company_id = new.company_id
      and e.ledger_id = v_ledger_id
      and abs(v.date - new.transaction_date) <= 3
      and (
        (new.direction = 'credit' and e.debit = new.amount and coalesce(e.credit, 0) = 0)
        or
        (new.direction = 'debit' and e.credit = new.amount and coalesce(e.debit, 0) = 0)
      )
  ) into v_match_exists;

  if not v_match_exists then
    raise exception 'The voucher must belong to this company and contain an exact, direction-compatible bank-ledger entry within three days.'
      using errcode = '23514';
  end if;

  new.matched_at := coalesce(new.matched_at, now());
  new.matched_by := coalesce(new.matched_by, auth.uid());
  return new;
end;
$$;

drop trigger if exists bank_statement_lines_validate_match on public.bank_statement_lines;
create trigger bank_statement_lines_validate_match
before insert or update of matched_voucher_id, match_status, statement_id, company_id, amount, direction, transaction_date
on public.bank_statement_lines
for each row execute function public.validate_bank_statement_line_match();

alter table public.bank_accounts enable row level security;
alter table public.bank_statements enable row level security;
alter table public.bank_statement_lines enable row level security;

drop policy if exists bank_accounts_owner_select on public.bank_accounts;
create policy bank_accounts_owner_select on public.bank_accounts
for select to authenticated
using (exists (
  select 1 from public.companies c where c.id = bank_accounts.company_id and c.owner_id = auth.uid()
));

drop policy if exists bank_accounts_owner_insert on public.bank_accounts;
create policy bank_accounts_owner_insert on public.bank_accounts
for insert to authenticated
with check (
  created_by = auth.uid()
  and exists (select 1 from public.companies c where c.id = bank_accounts.company_id and c.owner_id = auth.uid())
  and exists (select 1 from public.ledgers l where l.id = bank_accounts.ledger_id and l.company_id = bank_accounts.company_id and l.type = 'Asset')
);

drop policy if exists bank_statements_owner_select on public.bank_statements;
create policy bank_statements_owner_select on public.bank_statements
for select to authenticated
using (exists (
  select 1 from public.companies c where c.id = bank_statements.company_id and c.owner_id = auth.uid()
));

drop policy if exists bank_statements_owner_insert on public.bank_statements;
create policy bank_statements_owner_insert on public.bank_statements
for insert to authenticated
with check (
  imported_by = auth.uid()
  and exists (select 1 from public.companies c where c.id = bank_statements.company_id and c.owner_id = auth.uid())
  and exists (select 1 from public.bank_accounts a where a.id = bank_statements.bank_account_id and a.company_id = bank_statements.company_id)
);

drop policy if exists bank_statement_lines_owner_select on public.bank_statement_lines;
create policy bank_statement_lines_owner_select on public.bank_statement_lines
for select to authenticated
using (exists (
  select 1 from public.companies c where c.id = bank_statement_lines.company_id and c.owner_id = auth.uid()
));

drop policy if exists bank_statement_lines_owner_insert on public.bank_statement_lines;
create policy bank_statement_lines_owner_insert on public.bank_statement_lines
for insert to authenticated
with check (
  match_status = 'unmatched'
  and matched_voucher_id is null
  and exists (select 1 from public.companies c where c.id = bank_statement_lines.company_id and c.owner_id = auth.uid())
  and exists (select 1 from public.bank_statements s where s.id = bank_statement_lines.statement_id and s.company_id = bank_statement_lines.company_id)
);

drop policy if exists bank_statement_lines_owner_update on public.bank_statement_lines;
create policy bank_statement_lines_owner_update on public.bank_statement_lines
for update to authenticated
using (exists (
  select 1 from public.companies c where c.id = bank_statement_lines.company_id and c.owner_id = auth.uid()
))
with check (
  exists (select 1 from public.companies c where c.id = bank_statement_lines.company_id and c.owner_id = auth.uid())
);

revoke all on public.bank_accounts from anon, authenticated;
revoke all on public.bank_statements from anon, authenticated;
revoke all on public.bank_statement_lines from anon, authenticated;
grant select, insert on public.bank_accounts to authenticated;
grant select, insert on public.bank_statements to authenticated;
grant select, insert on public.bank_statement_lines to authenticated;
grant update (match_status, matched_voucher_id, matched_at, matched_by) on public.bank_statement_lines to authenticated;

create or replace function public.import_bank_statement(
  p_company_id uuid,
  p_bank_account_id uuid,
  p_file_name text,
  p_file_sha256 text,
  p_period_start date,
  p_period_end date,
  p_rows jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_statement_id uuid;
  v_count integer;
begin
  if auth.uid() is null or not exists (
    select 1 from public.companies c where c.id = p_company_id and c.owner_id = auth.uid()
  ) then
    raise exception 'You are not authorized to import statements for this company.' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.bank_accounts a where a.id = p_bank_account_id and a.company_id = p_company_id
  ) then
    raise exception 'Bank account does not belong to this company.' using errcode = '23503';
  end if;

  if p_file_name is null or length(trim(p_file_name)) < 1 or length(p_file_name) > 160
     or p_file_sha256 !~ '^[a-f0-9]{64}$'
     or p_period_start is null or p_period_end is null or p_period_start > p_period_end
     or jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'Invalid bank statement metadata.' using errcode = '22023';
  end if;

  v_count := jsonb_array_length(p_rows);
  if v_count < 1 or v_count > 10000 then
    raise exception 'A statement must contain between 1 and 10,000 transactions.' using errcode = '22023';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_rows) as x(
      transaction_date date,
      description text,
      reference text,
      amount numeric,
      direction text,
      row_number integer
    )
    where transaction_date is null
       or transaction_date < p_period_start
       or transaction_date > p_period_end
       or amount is null or amount <= 0
       or direction not in ('debit', 'credit')
       or row_number is null or row_number <= 0
       or length(coalesce(description, '')) > 500
       or length(coalesce(reference, '')) > 200
  ) then
    raise exception 'The statement contains invalid transaction rows.' using errcode = '22023';
  end if;

  if (select count(distinct x.row_number) from jsonb_to_recordset(p_rows) as x(row_number integer)) <> v_count then
    raise exception 'Statement row numbers must be unique.' using errcode = '22023';
  end if;

  insert into public.bank_statements (
    company_id, bank_account_id, file_name, file_sha256, period_start, period_end,
    imported_row_count, imported_by
  ) values (
    p_company_id, p_bank_account_id, p_file_name, p_file_sha256, p_period_start, p_period_end,
    v_count, auth.uid()
  ) returning id into v_statement_id;

  insert into public.bank_statement_lines (
    company_id, statement_id, transaction_date, description, reference,
    amount, direction, row_number
  )
  select
    p_company_id, v_statement_id, x.transaction_date, coalesce(x.description, ''),
    coalesce(x.reference, ''), x.amount, x.direction, x.row_number
  from jsonb_to_recordset(p_rows) as x(
    transaction_date date,
    description text,
    reference text,
    amount numeric,
    direction text,
    row_number integer
  );

  return jsonb_build_object(
    'id', v_statement_id,
    'company_id', p_company_id,
    'bank_account_id', p_bank_account_id,
    'file_name', p_file_name,
    'file_sha256', p_file_sha256,
    'period_start', p_period_start,
    'period_end', p_period_end,
    'imported_row_count', v_count,
    'imported_at', now()
  );
end;
$$;

create or replace function public.match_bank_statement_line(
  p_line_id uuid,
  p_voucher_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_line public.bank_statement_lines%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;

  select * into v_line
  from public.bank_statement_lines
  where id = p_line_id
    and match_status = 'unmatched'
  for update;

  if not found then
    raise exception 'The bank statement line is unavailable or already matched.' using errcode = 'P0002';
  end if;

  update public.bank_statement_lines
  set match_status = 'matched',
      matched_voucher_id = p_voucher_id,
      matched_at = now(),
      matched_by = auth.uid()
  where id = p_line_id;

  return jsonb_build_object('line_id', p_line_id, 'voucher_id', p_voucher_id, 'status', 'matched');
end;
$$;

revoke all on function public.import_bank_statement(uuid, uuid, text, text, date, date, jsonb) from public, anon;
revoke all on function public.match_bank_statement_line(uuid, uuid) from public, anon;
grant execute on function public.import_bank_statement(uuid, uuid, text, text, date, date, jsonb) to authenticated;
grant execute on function public.match_bank_statement_line(uuid, uuid) to authenticated;

comment on table public.bank_accounts is 'Bank account metadata linked to an existing company Asset ledger. Does not store full account numbers or credentials.';
comment on table public.bank_statements is 'Imported statement metadata. Original CSV files are not stored.';
comment on table public.bank_statement_lines is 'Normalized bank statement transactions and confirmed links to existing vouchers.';
