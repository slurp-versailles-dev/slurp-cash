-- =====================================================================
-- SLURP CASH — Schéma principal
-- Toutes les tables financières sont rattachées à une société (company_id)
-- pour permettre l'ajout ultérieur d'autres établissements.
-- Les montants sont en EUR, numeric(14,2). Les dates sont des dates
-- calendaires Europe/Paris (type date) ou des horodatages UTC (timestamptz).
-- =====================================================================

create extension if not exists pgcrypto;

-- Toutes les données de SLURP CASH vivent dans le schéma « cash »,
-- isolé des autres applications hébergées dans le même projet Supabase.
create schema if not exists cash;
grant usage on schema cash to authenticated, service_role;
revoke all on schema cash from anon;
alter default privileges in schema cash grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema cash grant all on tables to service_role;
alter default privileges in schema cash grant usage, select on sequences to authenticated, service_role;
alter default privileges in schema cash grant execute on functions to authenticated, service_role;
alter default privileges in schema cash revoke execute on functions from public;

-- ---------------------------------------------------------------------
-- Types énumérés
-- ---------------------------------------------------------------------
create type cash.app_role as enum ('admin', 'dirigeant', 'consultation');
create type cash.flow_direction as enum ('in', 'out');
create type cash.event_status as enum ('previsionnel', 'confirme', 'en_attente', 'paye', 'encaisse', 'annule', 'en_retard');
create type cash.reliability_level as enum ('reel', 'confirme', 'estime');
create type cash.category_family as enum ('encaissements', 'achats', 'charges_fixes', 'personnel', 'fiscalite', 'financements', 'investissements');
create type cash.invoice_status as enum ('brouillon', 'a_payer', 'partiellement_payee', 'payee', 'annulee');
create type cash.payment_term as enum ('comptant', 'j7', 'j15', 'j30', 'j30_fdm', 'j45', 'j45_fdm', 'j60', 'personnalise');
create type cash.frequency as enum ('hebdomadaire', 'mensuelle', 'bimestrielle', 'trimestrielle', 'semestrielle', 'annuelle');
create type cash.payment_method as enum ('prelevement', 'virement', 'cb', 'cheque', 'especes', 'lcr', 'autre');

-- ---------------------------------------------------------------------
-- Utilisateurs, sociétés, rôles
-- ---------------------------------------------------------------------
create table cash.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  full_name text,
  created_at timestamptz not null default now()
);
comment on table cash.profiles is 'Utilisateurs de l''application (table « users » du cahier des charges).';

create table cash.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  legal_form text default 'SARL',
  siren text,
  city text,
  timezone text not null default 'Europe/Paris',
  currency text not null default 'EUR' check (currency = 'EUR'),
  fiscal_year_start_month smallint not null default 1 check (fiscal_year_start_month between 1 and 12),
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table cash.company_members (
  company_id uuid not null references cash.companies (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role cash.app_role not null default 'consultation',
  created_at timestamptz not null default now(),
  primary key (company_id, user_id)
);
create index company_members_user_idx on cash.company_members (user_id);

-- Fonctions d'autorisation utilisées par les politiques RLS.
create or replace function cash.has_company_access(p_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from cash.company_members m
    where m.company_id = p_company and m.user_id = (select auth.uid())
  );
$$;

create or replace function cash.can_write_company(p_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from cash.company_members m
    where m.company_id = p_company and m.user_id = (select auth.uid())
      and m.role in ('admin', 'dirigeant')
  );
$$;

create or replace function cash.is_company_admin(p_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from cash.company_members m
    where m.company_id = p_company and m.user_id = (select auth.uid())
      and m.role = 'admin'
  );
$$;

-- ---------------------------------------------------------------------
-- Catégories (arborescence : famille > catégorie > sous-catégorie)
-- ---------------------------------------------------------------------
create table cash.categories (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references cash.companies (id) on delete cascade,
  parent_id uuid references cash.categories (id) on delete cascade,
  name text not null,
  family cash.category_family not null,
  direction cash.flow_direction not null,
  is_recurring boolean not null default false,
  is_fixed boolean not null default false,
  vat_rate numeric(5,2) check (vat_rate is null or vat_rate between 0 and 100),
  accounting_account text,
  monthly_budget numeric(14,2) check (monthly_budget is null or monthly_budget >= 0),
  annual_budget numeric(14,2) check (annual_budget is null or annual_budget >= 0),
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, parent_id, name)
);
create index categories_company_idx on cash.categories (company_id, family);
create index categories_parent_idx on cash.categories (parent_id);

create view cash.subcategories with (security_invoker = true) as
  select * from cash.categories where parent_id is not null;

-- ---------------------------------------------------------------------
-- Banque
-- ---------------------------------------------------------------------
create table cash.bank_accounts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references cash.companies (id) on delete cascade,
  name text not null,
  bank_name text,
  iban_last4 text check (iban_last4 is null or iban_last4 ~ '^[0-9A-Z]{4}$'),
  currency text not null default 'EUR',
  -- Mode « calcule » : solde initial + transactions postérieures.
  -- Mode « releve »  : dernier solde communiqué par la banque / Pennylane.
  balance_mode text not null default 'calcule' check (balance_mode in ('calcule', 'releve')),
  initial_balance numeric(14,2) not null default 0,
  initial_balance_date date not null default current_date,
  reported_balance numeric(14,2),
  reported_balance_at timestamptz,
  external_source text,
  external_id text,
  is_active boolean not null default true,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, external_source, external_id)
);
create index bank_accounts_company_idx on cash.bank_accounts (company_id);

-- ---------------------------------------------------------------------
-- Fournisseurs
-- ---------------------------------------------------------------------
create table cash.suppliers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references cash.companies (id) on delete cascade,
  name text not null,
  category_id uuid references cash.categories (id) on delete set null,
  contact_name text,
  email text,
  phone text,
  payment_term cash.payment_term not null default 'j30',
  payment_delay_days integer check (payment_delay_days is null or payment_delay_days between 0 and 365),
  order_frequency text,
  delivery_weekday smallint check (delivery_weekday between 1 and 7),
  debit_day smallint check (debit_day between 1 and 31),
  payment_method cash.payment_method not null default 'virement',
  iban_last4 text check (iban_last4 is null or iban_last4 ~ '^[0-9A-Z]{4}$'),
  avg_order_amount numeric(14,2),
  notes text,
  external_source text,
  external_id text,
  is_active boolean not null default true,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, external_source, external_id)
);
create index suppliers_company_idx on cash.suppliers (company_id, name);
create unique index suppliers_company_name_uidx on cash.suppliers (company_id, lower(name));

-- ---------------------------------------------------------------------
-- Abonnements et charges récurrentes
-- ---------------------------------------------------------------------
create table cash.subscriptions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references cash.companies (id) on delete cascade,
  name text not null,
  category_id uuid references cash.categories (id) on delete set null,
  supplier_id uuid references cash.suppliers (id) on delete set null,
  amount_ht numeric(14,2) not null check (amount_ht >= 0),
  vat_amount numeric(14,2) not null default 0 check (vat_amount >= 0),
  amount_ttc numeric(14,2) not null check (amount_ttc >= 0),
  frequency cash.frequency not null default 'mensuelle',
  next_debit_date date not null,
  payment_method cash.payment_method not null default 'prelevement',
  renewal_date date,
  commitment_end_date date,
  notice_days integer,
  cancellable boolean not null default true,
  is_important boolean not null default false,
  status text not null default 'actif' check (status in ('actif', 'suspendu', 'resilie')),
  notes text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint subscriptions_ttc_check check (abs(amount_ttc - (amount_ht + vat_amount)) <= 0.01)
);
create index subscriptions_company_idx on cash.subscriptions (company_id, status);

create table cash.recurring_expenses (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references cash.companies (id) on delete cascade,
  name text not null,
  category_id uuid references cash.categories (id) on delete set null,
  supplier_id uuid references cash.suppliers (id) on delete set null,
  amount_ht numeric(14,2) not null check (amount_ht >= 0),
  vat_amount numeric(14,2) not null default 0 check (vat_amount >= 0),
  amount_ttc numeric(14,2) not null check (amount_ttc >= 0),
  frequency cash.frequency not null default 'mensuelle',
  day_of_month smallint not null default 5 check (day_of_month between 1 and 31),
  start_date date not null default current_date,
  end_date date,
  payment_method cash.payment_method not null default 'prelevement',
  is_fixed boolean not null default true,
  is_active boolean not null default true,
  notes text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint recurring_ttc_check check (abs(amount_ttc - (amount_ht + vat_amount)) <= 0.01),
  constraint recurring_dates_check check (end_date is null or end_date >= start_date)
);
create index recurring_expenses_company_idx on cash.recurring_expenses (company_id, is_active);

-- ---------------------------------------------------------------------
-- Factures fournisseurs
-- ---------------------------------------------------------------------
create table cash.imports (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references cash.companies (id) on delete cascade,
  import_type text not null check (import_type in ('bancaire_csv', 'bancaire_excel', 'factures_csv', 'factures_excel', 'facture_pdf', 'facture_photo', 'echeancier_pret', 'chiffre_affaires')),
  file_name text,
  file_path text,
  status text not null default 'en_cours' check (status in ('en_cours', 'termine', 'erreur', 'annule')),
  rows_total integer not null default 0,
  rows_imported integer not null default 0,
  rows_duplicates integer not null default 0,
  rows_errors integer not null default 0,
  errors jsonb not null default '[]'::jsonb,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index imports_company_idx on cash.imports (company_id, created_at desc);

create table cash.supplier_invoices (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references cash.companies (id) on delete cascade,
  supplier_id uuid references cash.suppliers (id) on delete restrict,
  category_id uuid references cash.categories (id) on delete set null,
  invoice_number text,
  invoice_date date not null,
  due_date date,
  payment_term cash.payment_term,
  payment_delay_days integer,
  expected_payment_date date not null,
  amount_ht numeric(14,2) not null,
  vat_amount numeric(14,2) not null default 0,
  amount_ttc numeric(14,2) not null,
  is_credit_note boolean not null default false,
  paid_amount numeric(14,2) not null default 0 check (paid_amount >= 0),
  status cash.invoice_status not null default 'a_payer',
  verified boolean not null default false,
  source text not null default 'manuel' check (source in ('manuel', 'ocr', 'csv', 'excel', 'pennylane')),
  external_id text,
  file_path text,
  ocr_data jsonb,
  import_id uuid references cash.imports (id) on delete set null,
  subscription_id uuid references cash.subscriptions (id) on delete set null,
  recurring_expense_id uuid references cash.recurring_expenses (id) on delete set null,
  notes text,
  is_demo boolean not null default false,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Règle : TTC = HT + TVA (au centime près). Un avoir a des montants positifs et is_credit_note = true.
  constraint supplier_invoices_ttc_check check (abs(amount_ttc - (amount_ht + vat_amount)) <= 0.01),
  constraint supplier_invoices_positive check (amount_ht >= 0 and amount_ttc >= 0 and vat_amount >= 0),
  constraint supplier_invoices_due_check check (due_date is null or due_date >= invoice_date),
  unique (company_id, source, external_id)
);
create unique index supplier_invoices_number_uidx on cash.supplier_invoices (company_id, supplier_id, invoice_number)
  where invoice_number is not null and status <> 'annulee';
create index supplier_invoices_company_idx on cash.supplier_invoices (company_id, status, expected_payment_date);
create index supplier_invoices_supplier_idx on cash.supplier_invoices (supplier_id, invoice_date desc);

create table cash.bank_transactions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references cash.companies (id) on delete cascade,
  bank_account_id uuid not null references cash.bank_accounts (id) on delete cascade,
  operation_date date not null,
  value_date date,
  label text not null,
  amount numeric(14,2) not null check (amount <> 0), -- positif = encaissement, négatif = décaissement
  category_id uuid references cash.categories (id) on delete set null,
  supplier_id uuid references cash.suppliers (id) on delete set null,
  source text not null default 'manuel' check (source in ('manuel', 'csv', 'excel', 'pennylane')),
  external_id text,
  dedup_hash text not null,
  import_id uuid references cash.imports (id) on delete set null,
  notes text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (bank_account_id, dedup_hash),
  unique (company_id, source, external_id)
);
create index bank_transactions_company_date_idx on cash.bank_transactions (company_id, operation_date desc);
create index bank_transactions_account_idx on cash.bank_transactions (bank_account_id, operation_date);
create index bank_transactions_category_idx on cash.bank_transactions (category_id);

create table cash.supplier_invoice_payments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references cash.companies (id) on delete cascade,
  invoice_id uuid not null references cash.supplier_invoices (id) on delete cascade,
  payment_date date not null,
  amount numeric(14,2) not null check (amount > 0),
  method cash.payment_method,
  bank_transaction_id uuid references cash.bank_transactions (id) on delete set null,
  notes text,
  confirmed_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index supplier_invoice_payments_invoice_idx on cash.supplier_invoice_payments (invoice_id);
-- Une même opération bancaire ne peut solder qu'une seule fois la même facture.
create unique index supplier_invoice_payments_tx_uidx on cash.supplier_invoice_payments (invoice_id, bank_transaction_id)
  where bank_transaction_id is not null;

create table cash.supplier_product_prices (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references cash.companies (id) on delete cascade,
  supplier_id uuid not null references cash.suppliers (id) on delete cascade,
  product_name text not null,
  unit text not null default 'kg',
  unit_price_ht numeric(14,4) not null check (unit_price_ht >= 0),
  price_date date not null default current_date,
  invoice_id uuid references cash.supplier_invoices (id) on delete set null,
  notes text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now()
);
create index supplier_product_prices_idx on cash.supplier_product_prices (company_id, lower(product_name), price_date desc);

-- ---------------------------------------------------------------------
-- Personnel
-- ---------------------------------------------------------------------
create table cash.employees (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references cash.companies (id) on delete cascade,
  first_name text not null,
  last_name text not null,
  job_title text,
  contract_type text default 'CDI',
  hire_date date,
  end_date date,
  is_executive boolean not null default false,
  gross_monthly numeric(14,2) not null default 0 check (gross_monthly >= 0),
  net_monthly numeric(14,2) not null default 0 check (net_monthly >= 0),
  employer_charges_monthly numeric(14,2) not null default 0 check (employer_charges_monthly >= 0),
  employee_contributions_monthly numeric(14,2) not null default 0 check (employee_contributions_monthly >= 0),
  other_monthly_costs numeric(14,2) not null default 0 check (other_monthly_costs >= 0),
  pay_day smallint not null default 28 check (pay_day between 1 and 31),
  is_active boolean not null default true,
  notes text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index employees_company_idx on cash.employees (company_id, is_active);

create table cash.payroll_forecasts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references cash.companies (id) on delete cascade,
  employee_id uuid not null references cash.employees (id) on delete cascade,
  period_month date not null check (extract(day from period_month) = 1),
  gross numeric(14,2) not null default 0,
  net numeric(14,2) not null default 0,
  employer_charges numeric(14,2) not null default 0,
  employee_contributions numeric(14,2) not null default 0,
  bonus numeric(14,2) not null default 0,
  overtime numeric(14,2) not null default 0,
  paid_leave numeric(14,2) not null default 0,
  expense_reimbursement numeric(14,2) not null default 0,
  payment_date date,
  status cash.event_status not null default 'previsionnel',
  notes text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (employee_id, period_month)
);

create table cash.social_contributions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references cash.companies (id) on delete cascade,
  organism text not null check (organism in ('URSSAF', 'Retraite complémentaire', 'Mutuelle', 'Prévoyance', 'Médecine du travail', 'France Travail', 'Autre')),
  period_month date not null check (extract(day from period_month) = 1),
  due_date date not null,
  amount numeric(14,2) not null check (amount >= 0),
  is_estimate boolean not null default true,
  status cash.event_status not null default 'previsionnel',
  paid_date date,
  notes text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, organism, period_month)
);

-- ---------------------------------------------------------------------
-- Emprunts
-- ---------------------------------------------------------------------
create table cash.loans (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references cash.companies (id) on delete cascade,
  lender text not null,
  label text not null,
  loan_type text not null default 'bancaire' check (loan_type in ('bancaire', 'bpi', 'honneur', 'relais_tva', 'compte_courant', 'credit_bail', 'autre')),
  principal numeric(14,2) not null check (principal > 0),
  disbursement_date date,
  first_installment_date date not null,
  duration_months integer not null check (duration_months between 1 and 480),
  deferral_months integer not null default 0 check (deferral_months >= 0),
  annual_rate numeric(7,4) not null default 0 check (annual_rate >= 0 and annual_rate < 100),
  monthly_payment numeric(14,2),
  insurance_monthly numeric(14,2) not null default 0 check (insurance_monthly >= 0),
  fees numeric(14,2) not null default 0 check (fees >= 0),
  debit_day smallint check (debit_day between 1 and 31),
  schedule_source text not null default 'calcule' check (schedule_source in ('calcule', 'importe')),
  category_id uuid references cash.categories (id) on delete set null,
  is_active boolean not null default true,
  notes text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table cash.loan_installments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references cash.companies (id) on delete cascade,
  loan_id uuid not null references cash.loans (id) on delete cascade,
  installment_number integer not null check (installment_number > 0),
  due_date date not null,
  principal_amount numeric(14,2) not null check (principal_amount >= 0),
  interest_amount numeric(14,2) not null check (interest_amount >= 0),
  insurance_amount numeric(14,2) not null default 0 check (insurance_amount >= 0),
  total_amount numeric(14,2) not null,
  remaining_principal numeric(14,2) not null check (remaining_principal >= 0),
  status cash.event_status not null default 'previsionnel',
  paid_date date,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  unique (loan_id, installment_number),
  constraint loan_installments_total_check check (abs(total_amount - (principal_amount + interest_amount + insurance_amount)) <= 0.01)
);
create index loan_installments_due_idx on cash.loan_installments (company_id, due_date);

-- ---------------------------------------------------------------------
-- TVA et fiscalité
-- ---------------------------------------------------------------------
create table cash.vat_periods (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references cash.companies (id) on delete cascade,
  period_start date not null,
  period_end date not null,
  regime text not null default 'reel_normal_mensuel' check (regime in ('reel_normal_mensuel', 'reel_normal_trimestriel', 'reel_simplifie')),
  vat_collected numeric(14,2) not null default 0,
  vat_deductible_goods numeric(14,2) not null default 0,
  vat_deductible_assets numeric(14,2) not null default 0,
  credit_carried_forward numeric(14,2) not null default 0 check (credit_carried_forward >= 0),
  declaration_date date,
  due_date date not null,
  payment_date date,
  amount_paid numeric(14,2),
  status text not null default 'a_declarer' check (status in ('estimee', 'a_declarer', 'declaree', 'payee')),
  data_source text not null default 'manuel' check (data_source in ('manuel', 'comptabilite', 'pennylane', 'estimation')),
  notes text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint vat_periods_dates_check check (period_end >= period_start),
  unique (company_id, period_start, period_end)
);

create table cash.tax_deadlines (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references cash.companies (id) on delete cascade,
  tax_type text not null check (tax_type in ('CFE', 'IS_acompte', 'IS_solde', 'CVAE', 'TVS', 'taxe_apprentissage', 'formation_continue', 'autre')),
  label text not null,
  due_date date not null,
  amount numeric(14,2) not null check (amount >= 0),
  is_estimate boolean not null default true,
  status cash.event_status not null default 'previsionnel',
  paid_date date,
  notes text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Investissements
-- ---------------------------------------------------------------------
create table cash.investments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references cash.companies (id) on delete cascade,
  label text not null,
  category_id uuid references cash.categories (id) on delete set null,
  supplier_id uuid references cash.suppliers (id) on delete set null,
  amount_ht numeric(14,2) not null check (amount_ht >= 0),
  vat_amount numeric(14,2) not null default 0 check (vat_amount >= 0),
  amount_ttc numeric(14,2) not null check (amount_ttc >= 0),
  planned_date date not null,
  paid_date date,
  status cash.event_status not null default 'previsionnel',
  financing text not null default 'fonds_propres' check (financing in ('fonds_propres', 'emprunt', 'credit_bail', 'subvention')),
  loan_id uuid references cash.loans (id) on delete set null,
  is_exceptional boolean not null default false,
  notes text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint investments_ttc_check check (abs(amount_ttc - (amount_ht + vat_amount)) <= 0.01)
);

-- ---------------------------------------------------------------------
-- Chiffre d'affaires
-- ---------------------------------------------------------------------
create table cash.revenue_targets (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references cash.companies (id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  target_ttc numeric(14,2) not null check (target_ttc >= 0),
  target_ht numeric(14,2) not null check (target_ht >= 0),
  notes text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, month)
);

-- CA comptabilisé (ventes du jour), distinct des encaissements bancaires.
create table cash.revenue_daily (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references cash.companies (id) on delete cascade,
  date date not null,
  amount_ttc numeric(14,2) not null check (amount_ttc >= 0),
  amount_ht numeric(14,2) not null check (amount_ht >= 0),
  vat_amount numeric(14,2) not null default 0 check (vat_amount >= 0),
  cb_amount numeric(14,2) not null default 0 check (cb_amount >= 0),
  cash_amount numeric(14,2) not null default 0 check (cash_amount >= 0),
  meal_voucher_amount numeric(14,2) not null default 0 check (meal_voucher_amount >= 0),
  other_amount numeric(14,2) not null default 0 check (other_amount >= 0),
  covers integer check (covers is null or covers >= 0),
  source text not null default 'manuel' check (source in ('manuel', 'popina', 'csv', 'excel')),
  notes text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, date),
  constraint revenue_daily_ttc_check check (abs(amount_ttc - (amount_ht + vat_amount)) <= 0.01),
  constraint revenue_daily_mix_check check (abs(amount_ttc - (cb_amount + cash_amount + meal_voucher_amount + other_amount)) <= 0.01)
);

-- ---------------------------------------------------------------------
-- Prévisions
-- ---------------------------------------------------------------------
create table cash.forecast_scenarios (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references cash.companies (id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('prudent', 'realiste', 'optimiste', 'personnalise')),
  revenue_factor numeric(6,4) not null default 1 check (revenue_factor between 0 and 3),
  extra_expense_pct numeric(6,2) not null default 0 check (extra_expense_pct between -50 and 200),
  extra_expense_monthly numeric(14,2) not null default 0,
  supplier_delay_days integer not null default 0 check (supplier_delay_days between -60 and 120),
  customer_delay_days integer not null default 0 check (customer_delay_days between 0 and 120),
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, name)
);

create table cash.financial_events (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references cash.companies (id) on delete cascade,
  label text not null,
  direction cash.flow_direction not null,
  category_id uuid references cash.categories (id) on delete set null,
  supplier_id uuid references cash.suppliers (id) on delete set null,
  planned_date date not null,
  actual_date date,
  planned_amount numeric(14,2) not null check (planned_amount >= 0),
  actual_amount numeric(14,2) check (actual_amount is null or actual_amount >= 0),
  vat_amount numeric(14,2),
  status cash.event_status not null default 'previsionnel',
  reliability cash.reliability_level not null default 'estime',
  source_type text not null default 'manuel' check (source_type in (
    'manuel', 'facture', 'abonnement', 'charge_fixe', 'salaire', 'cotisation', 'emprunt',
    'tva', 'tva_estimee', 'impot', 'investissement', 'ca_previsionnel', 'ca_reel', 'pennylane')),
  source_id uuid,
  source_key text,
  bank_transaction_id uuid references cash.bank_transactions (id) on delete set null,
  is_locked boolean not null default false,
  metadata jsonb not null default '{}'::jsonb,
  notes text,
  is_demo boolean not null default false,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, source_key)
);
create index financial_events_company_date_idx on cash.financial_events (company_id, planned_date);
create index financial_events_status_idx on cash.financial_events (company_id, status);
create index financial_events_source_idx on cash.financial_events (company_id, source_type, source_id);
-- Une opération bancaire ne peut solder qu'un seul mouvement prévisionnel (anti double comptage).
create unique index financial_events_bank_tx_uidx on cash.financial_events (bank_transaction_id) where bank_transaction_id is not null;

create table cash.cash_forecasts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references cash.companies (id) on delete cascade,
  scenario_id uuid references cash.forecast_scenarios (id) on delete set null,
  scenario_kind text not null,
  reference_date date not null,
  reference_balance numeric(14,2) not null,
  horizons jsonb not null,
  series jsonb not null,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index cash_forecasts_company_idx on cash.cash_forecasts (company_id, reference_date desc);

create table cash.budgets (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references cash.companies (id) on delete cascade,
  category_id uuid not null references cash.categories (id) on delete cascade,
  year smallint not null check (year between 2000 and 2100),
  month smallint check (month between 1 and 12), -- null = budget annuel
  amount numeric(14,2) not null check (amount >= 0),
  notes text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index budgets_uidx on cash.budgets (company_id, category_id, year, coalesce(month, 0));

-- ---------------------------------------------------------------------
-- Alertes
-- ---------------------------------------------------------------------
create table cash.alert_rules (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references cash.companies (id) on delete cascade,
  rule_type text not null check (rule_type in (
    'solde_negatif', 'seuil_minimum', 'seuil_bas', 'facture_bientot_echue', 'facture_en_retard',
    'echeance_pret', 'echeance_sociale', 'tva_a_payer', 'prelevement_abonnement', 'renouvellement_abonnement',
    'depassement_budget', 'baisse_anormale', 'hausse_fournisseur', 'prelevement_important')),
  label text not null,
  threshold numeric(14,2),
  days_ahead integer not null default 7 check (days_ahead between 0 and 365),
  priority text not null default 'moyenne' check (priority in ('critique', 'haute', 'moyenne', 'basse')),
  is_enabled boolean not null default true,
  email_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, rule_type)
);

create table cash.alerts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references cash.companies (id) on delete cascade,
  rule_type text not null,
  priority text not null check (priority in ('critique', 'haute', 'moyenne', 'basse')),
  title text not null,
  message text not null,
  due_date date,
  amount numeric(14,2),
  related_table text,
  related_id uuid,
  dedup_key text not null,
  status text not null default 'active' check (status in ('active', 'lue', 'resolue', 'ignoree')),
  email_sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique (company_id, dedup_key)
);
create index alerts_company_status_idx on cash.alerts (company_id, status, priority);

-- ---------------------------------------------------------------------
-- Intégrations, synchronisations, audit
-- ---------------------------------------------------------------------
create table cash.integration_connections (
  company_id uuid not null references cash.companies (id) on delete cascade,
  provider text not null check (provider in ('pennylane', 'powens', 'bridge', 'ocr')),
  status text not null default 'non_configure' check (status in ('non_configure', 'actif', 'erreur', 'desactive')),
  auto_sync boolean not null default true,
  last_sync_at timestamptz,
  last_success_at timestamptz,
  last_error text,
  settings jsonb not null default '{}'::jsonb, -- jamais de secret ici : les clés sont dans les variables d'environnement serveur
  updated_at timestamptz not null default now(),
  primary key (company_id, provider)
);

create table cash.sync_logs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references cash.companies (id) on delete cascade,
  provider text not null,
  trigger text not null default 'manuel' check (trigger in ('manuel', 'planifie')),
  resource text not null,
  status text not null default 'en_cours' check (status in ('en_cours', 'succes', 'partiel', 'erreur')),
  items_created integer not null default 0,
  items_updated integer not null default 0,
  items_skipped integer not null default 0,
  error_message text,
  details jsonb not null default '{}'::jsonb,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  created_by uuid references auth.users (id) on delete set null
);
create index sync_logs_company_idx on cash.sync_logs (company_id, started_at desc);

create table cash.audit_logs (
  id bigint generated always as identity primary key,
  company_id uuid references cash.companies (id) on delete cascade,
  table_name text not null,
  record_id uuid,
  action text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  old_data jsonb,
  new_data jsonb,
  changed_by uuid,
  changed_at timestamptz not null default now()
);
create index audit_logs_company_idx on cash.audit_logs (company_id, changed_at desc);
create index audit_logs_record_idx on cash.audit_logs (table_name, record_id);
