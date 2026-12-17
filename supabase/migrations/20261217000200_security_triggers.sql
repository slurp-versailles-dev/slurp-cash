-- =====================================================================
-- SLURP CASH — Sécurité (RLS), déclencheurs, historisation, fonctions
-- =====================================================================

-- ---------------------------------------------------------------------
-- updated_at automatique
-- ---------------------------------------------------------------------
create or replace function cash.set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array[
    'companies', 'categories', 'bank_accounts', 'suppliers', 'subscriptions', 'recurring_expenses',
    'supplier_invoices', 'bank_transactions', 'employees', 'payroll_forecasts', 'social_contributions',
    'loans', 'vat_periods', 'tax_deadlines', 'investments', 'revenue_targets', 'revenue_daily',
    'forecast_scenarios', 'financial_events', 'budgets', 'alert_rules', 'alerts'
  ] loop
    execute format('create trigger set_updated_at before update on cash.%I for each row execute function cash.set_updated_at()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Profil créé à l'inscription
-- ---------------------------------------------------------------------
create or replace function cash.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into cash.profiles (id, email, full_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
exception when others then
  -- Ne jamais bloquer une inscription (la base d'authentification est partagée avec une autre application).
  raise warning 'cash.handle_new_user : %', sqlerrm;
  return new;
end $$;

create trigger cash_on_auth_user_created
  after insert on auth.users
  for each row execute function cash.handle_new_user();

-- Utilisateurs déjà existants (base partagée) : profils créés une fois.
insert into cash.profiles (id, email, full_name)
select id, email, split_part(email, '@', 1) from auth.users
on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- Historisation (audit) des modifications financières importantes
-- ---------------------------------------------------------------------
create or replace function cash.audit_trigger()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
begin
  if tg_op = 'UPDATE' and (v_old - 'updated_at') = (v_new - 'updated_at') then
    return new;
  end if;
  insert into cash.audit_logs (company_id, table_name, record_id, action, old_data, new_data, changed_by)
  values (
    case when tg_table_name = 'companies' then coalesce((v_new ->> 'id')::uuid, (v_old ->> 'id')::uuid)
         else coalesce((v_new ->> 'company_id')::uuid, (v_old ->> 'company_id')::uuid) end,
    tg_table_name,
    case when tg_table_name = 'company_members' then coalesce((v_new ->> 'user_id')::uuid, (v_old ->> 'user_id')::uuid)
         else coalesce((v_new ->> 'id')::uuid, (v_old ->> 'id')::uuid) end,
    tg_op, v_old, v_new, (select auth.uid())
  );
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array[
    'bank_accounts', 'bank_transactions', 'suppliers', 'supplier_invoices', 'supplier_invoice_payments',
    'subscriptions', 'recurring_expenses', 'employees', 'payroll_forecasts', 'social_contributions',
    'loans', 'vat_periods', 'tax_deadlines', 'investments', 'budgets', 'forecast_scenarios',
    'revenue_targets', 'revenue_daily', 'categories', 'company_members', 'companies'
  ] loop
    execute format('create trigger audit_changes after insert or update or delete on cash.%I for each row execute function cash.audit_trigger()', t);
  end loop;
end $$;

-- Mouvements prévisionnels : on historise les saisies manuelles, les modifications
-- de statut, de montant ou de date, et les suppressions de mouvements verrouillés.
-- Les régénérations automatiques sans changement métier ne polluent pas l'historique.
create trigger audit_events_insert after insert on cash.financial_events
  for each row when (new.source_type = 'manuel')
  execute function cash.audit_trigger();
create trigger audit_events_update after update on cash.financial_events
  for each row when (
    old.status is distinct from new.status
    or old.actual_amount is distinct from new.actual_amount
    or old.actual_date is distinct from new.actual_date
    or old.bank_transaction_id is distinct from new.bank_transaction_id
    or (new.is_locked and (old.planned_amount is distinct from new.planned_amount or old.planned_date is distinct from new.planned_date))
    or new.source_type = 'manuel')
  execute function cash.audit_trigger();
create trigger audit_events_delete after delete on cash.financial_events
  for each row when (old.source_type = 'manuel' or old.is_locked or old.status in ('paye', 'encaisse'))
  execute function cash.audit_trigger();

-- ---------------------------------------------------------------------
-- Paiements fournisseurs → statut de la facture
-- Une facture n'est jamais marquée payée sans enregistrement d'un paiement
-- (confirmation manuelle ou rapprochement bancaire).
-- ---------------------------------------------------------------------
create or replace function cash.refresh_invoice_payment_status()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_invoice uuid := coalesce(new.invoice_id, old.invoice_id);
  v_paid numeric(14,2);
  v_ttc numeric(14,2);
  v_status cash.invoice_status;
begin
  select coalesce(sum(amount), 0) into v_paid from cash.supplier_invoice_payments where invoice_id = v_invoice;
  select amount_ttc, status into v_ttc, v_status from cash.supplier_invoices where id = v_invoice;
  if v_status in ('annulee', 'brouillon') then
    update cash.supplier_invoices set paid_amount = v_paid where id = v_invoice;
  else
    update cash.supplier_invoices
      set paid_amount = v_paid,
          status = case
            when v_paid >= v_ttc - 0.005 then 'payee'::cash.invoice_status
            when v_paid > 0 then 'partiellement_payee'::cash.invoice_status
            else 'a_payer'::cash.invoice_status end
      where id = v_invoice;
  end if;
  return coalesce(new, old);
end $$;

create trigger invoice_payments_refresh
  after insert or update or delete on cash.supplier_invoice_payments
  for each row execute function cash.refresh_invoice_payment_status();

-- Un paiement ne peut pas dépasser le restant dû (tolérance d'un centime).
create or replace function cash.check_invoice_payment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_ttc numeric(14,2); v_paid numeric(14,2);
begin
  select amount_ttc into v_ttc from cash.supplier_invoices where id = new.invoice_id;
  select coalesce(sum(amount), 0) into v_paid from cash.supplier_invoice_payments
    where invoice_id = new.invoice_id and id <> new.id;
  if v_paid + new.amount > v_ttc + 0.01 then
    raise exception 'Paiement supérieur au restant dû (% € restant)', v_ttc - v_paid using errcode = '23514';
  end if;
  if new.company_id <> (select company_id from cash.supplier_invoices where id = new.invoice_id) then
    raise exception 'Société incohérente' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger invoice_payments_check
  before insert or update on cash.supplier_invoice_payments
  for each row execute function cash.check_invoice_payment();

-- Cohérence société : une transaction doit appartenir au même établissement que son compte.
create or replace function cash.check_same_company_account()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.company_id <> (select company_id from cash.bank_accounts where id = new.bank_account_id) then
    raise exception 'Le compte bancaire n''appartient pas à cet établissement' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger bank_transactions_company_check
  before insert or update on cash.bank_transactions
  for each row execute function cash.check_same_company_account();

-- ---------------------------------------------------------------------
-- Soldes bancaires (vue)
-- ---------------------------------------------------------------------
create view cash.bank_account_balances with (security_invoker = true) as
select
  a.id,
  a.company_id,
  a.name,
  a.bank_name,
  a.balance_mode,
  a.is_active,
  a.is_demo,
  case
    when a.balance_mode = 'releve' and a.reported_balance is not null then a.reported_balance
    else a.initial_balance + coalesce((
      select sum(t.amount) from cash.bank_transactions t
      where t.bank_account_id = a.id and t.operation_date > a.initial_balance_date), 0)
  end as balance,
  case
    when a.balance_mode = 'releve' and a.reported_balance_at is not null then a.reported_balance_at
    else greatest(a.updated_at, coalesce((select max(t.created_at) from cash.bank_transactions t where t.bank_account_id = a.id), a.updated_at))
  end as balance_at,
  (select max(t.operation_date) from cash.bank_transactions t where t.bank_account_id = a.id) as last_transaction_date
from cash.bank_accounts a;

-- ---------------------------------------------------------------------
-- Catégories par défaut d'un restaurant
-- ---------------------------------------------------------------------
create or replace function cash.seed_default_categories(p_company uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r record;
  i integer := 0;
begin
  for r in
    select * from (values
      -- famille, sens, nom, récurrent, fixe, taux TVA, compte
      ('encaissements','in','CA Popina', true, false, null::numeric, '706'),
      ('encaissements','in','Paiements CB', true, false, null, '511'),
      ('encaissements','in','Espèces', true, false, null, '530'),
      ('encaissements','in','Titres-restaurant', true, false, null, '511'),
      ('encaissements','in','Ventes à emporter', true, false, 10, '706'),
      ('encaissements','in','Ventes événements et privatisations', false, false, 10, '706'),
      ('encaissements','in','Ventes de bouteilles', true, false, 20, '707'),
      ('encaissements','in','Ateliers dégustation', false, false, 20, '706'),
      ('encaissements','in','Autres produits', false, false, null, '758'),
      ('achats','out','Fruits et légumes', true, false, 5.5, '601'),
      ('achats','out','Produits laitiers', true, false, 5.5, '601'),
      ('achats','out','Fromages', true, false, 5.5, '601'),
      ('achats','out','Viandes', true, false, 5.5, '601'),
      ('achats','out','Poissons', true, false, 5.5, '601'),
      ('achats','out','Épicerie', true, false, 5.5, '601'),
      ('achats','out','Produits secs', true, false, 5.5, '601'),
      ('achats','out','Café et thé', true, false, 5.5, '601'),
      ('achats','out','Vins et champagnes', true, false, 20, '607'),
      ('achats','out','Boissons sans alcool', true, false, 5.5, '607'),
      ('achats','out','Bières et autres boissons', true, false, 20, '607'),
      ('achats','out','Pâtisserie', true, false, 5.5, '601'),
      ('achats','out','Produits d''entretien', true, false, 20, '6063'),
      ('achats','out','Emballages', true, false, 20, '6026'),
      ('achats','out','Consommables', true, false, 20, '6063'),
      ('achats','out','Petit matériel', false, false, 20, '6063'),
      ('achats','out','Sous-traitance', false, false, 20, '604'),
      ('charges_fixes','out','Loyer', true, true, 20, '6132'),
      ('charges_fixes','out','Charges locatives', true, true, 20, '614'),
      ('charges_fixes','out','Eau', true, true, 5.5, '6061'),
      ('charges_fixes','out','Électricité', true, true, 20, '6061'),
      ('charges_fixes','out','Gaz', true, true, 20, '6061'),
      ('charges_fixes','out','Internet', true, true, 20, '626'),
      ('charges_fixes','out','Téléphonie', true, true, 20, '626'),
      ('charges_fixes','out','Assurances', true, true, 0, '616'),
      ('charges_fixes','out','Expert-comptable', true, true, 20, '6226'),
      ('charges_fixes','out','Logiciels', true, true, 20, '6156'),
      ('charges_fixes','out','Popina', true, true, 20, '6156'),
      ('charges_fixes','out','Publicité', false, false, 20, '623'),
      ('charges_fixes','out','Marketing', false, false, 20, '623'),
      ('charges_fixes','out','SACEM', true, true, 20, '6516'),
      ('charges_fixes','out','Frais bancaires', true, true, 0, '627'),
      ('charges_fixes','out','Entretien', true, true, 20, '615'),
      ('charges_fixes','out','Maintenance', true, true, 20, '615'),
      ('charges_fixes','out','Crédit-bail', true, true, 20, '612'),
      ('charges_fixes','out','Location de matériel', true, true, 20, '6135'),
      ('charges_fixes','out','Honoraires', false, false, 20, '6226'),
      ('charges_fixes','out','Abonnements divers', true, true, 20, '6181'),
      ('personnel','out','Salaires bruts', true, true, null, '641'),
      ('personnel','out','Salaires nets', true, true, null, '421'),
      ('personnel','out','Charges patronales', true, true, null, '645'),
      ('personnel','out','Cotisations salariales', true, true, null, '431'),
      ('personnel','out','URSSAF', true, true, null, '431'),
      ('personnel','out','Mutuelle', true, true, null, '437'),
      ('personnel','out','Prévoyance', true, true, null, '437'),
      ('personnel','out','Retraite complémentaire', true, true, null, '437'),
      ('personnel','out','Médecine du travail', true, true, null, '6475'),
      ('personnel','out','Congés payés', false, false, null, '6412'),
      ('personnel','out','Primes', false, false, null, '6413'),
      ('personnel','out','Heures supplémentaires', false, false, null, '641'),
      ('personnel','out','Rémunération dirigeants', true, true, null, '644'),
      ('personnel','out','Remboursements de frais', false, false, null, '625'),
      ('fiscalite','out','TVA collectée', true, false, null, '44571'),
      ('fiscalite','out','TVA déductible', true, false, null, '44566'),
      ('fiscalite','out','TVA à payer', true, false, null, '44551'),
      ('fiscalite','in','Crédit de TVA', false, false, null, '44567'),
      ('fiscalite','out','CFE', true, true, null, '63511'),
      ('fiscalite','out','Impôt sur les sociétés', true, false, null, '695'),
      ('fiscalite','out','Taxes diverses', false, false, null, '637'),
      ('financements','out','Prêts bancaires', true, true, null, '164'),
      ('financements','out','Prêts BPI', true, true, null, '164'),
      ('financements','out','Prêts d''honneur', true, true, null, '1675'),
      ('financements','out','Prêts relais TVA', false, false, null, '519'),
      ('financements','in','Comptes courants associés', false, false, null, '455'),
      ('financements','out','Crédit-bail (financement)', true, true, null, '612'),
      ('financements','out','Remboursements de capital', true, true, null, '164'),
      ('financements','out','Intérêts', true, true, null, '6611'),
      ('financements','out','Assurances de prêts', true, true, null, '616'),
      ('financements','out','Frais financiers', false, false, null, '627'),
      ('investissements','out','Travaux', false, false, 20, '2135'),
      ('investissements','out','Mobilier', false, false, 20, '2184'),
      ('investissements','out','Matériel cuisine', false, false, 20, '2154'),
      ('investissements','out','Machine à café', false, false, 20, '2154'),
      ('investissements','out','Moulin à café', false, false, 20, '2154'),
      ('investissements','out','Informatique', false, false, 20, '2183'),
      ('investissements','out','Caisse', false, false, 20, '2183'),
      ('investissements','out','Matériel divers', false, false, 20, '2154'),
      ('investissements','out','Dépôts de garantie', false, false, null, '275'),
      ('investissements','out','Frais d''établissement', false, false, 20, '201'),
      ('investissements','out','Dépenses exceptionnelles', false, false, 20, '671')
    ) as v(family, direction, name, recurring, fixed, vat, account)
  loop
    i := i + 1;
    insert into cash.categories (company_id, name, family, direction, is_recurring, is_fixed, vat_rate, accounting_account, sort_order)
    values (p_company, r.name, r.family::cash.category_family, r.direction::cash.flow_direction, r.recurring, r.fixed, r.vat, r.account, i)
    on conflict (company_id, parent_id, name) do nothing;
  end loop;
end $$;

create or replace function cash.seed_default_settings(p_company uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into cash.forecast_scenarios (company_id, name, kind, revenue_factor, extra_expense_pct, extra_expense_monthly, supplier_delay_days, customer_delay_days, is_default)
  values
    (p_company, 'Prudent', 'prudent', 0.85, 5, 0, 0, 2, false),
    (p_company, 'Réaliste', 'realiste', 1, 0, 0, 0, 0, true),
    (p_company, 'Optimiste', 'optimiste', 1.08, 0, 0, 0, 0, false)
  on conflict (company_id, name) do nothing;

  insert into cash.alert_rules (company_id, rule_type, label, threshold, days_ahead, priority)
  values
    (p_company, 'solde_negatif', 'Solde prévisionnel négatif', 0, 30, 'critique'),
    (p_company, 'seuil_minimum', 'Solde prévisionnel sous le seuil minimum', 5000, 30, 'haute'),
    (p_company, 'seuil_bas', 'Solde prévisionnel sous le seuil de vigilance', 10000, 30, 'moyenne'),
    (p_company, 'facture_bientot_echue', 'Facture fournisseur bientôt échue', null, 3, 'moyenne'),
    (p_company, 'facture_en_retard', 'Facture fournisseur en retard', null, 0, 'haute'),
    (p_company, 'echeance_pret', 'Échéance de prêt imminente', null, 5, 'moyenne'),
    (p_company, 'echeance_sociale', 'Échéance URSSAF / sociale à venir', null, 7, 'haute'),
    (p_company, 'tva_a_payer', 'TVA à payer prochainement', null, 10, 'haute'),
    (p_company, 'prelevement_abonnement', 'Prélèvement d''abonnement imminent', null, 3, 'basse'),
    (p_company, 'renouvellement_abonnement', 'Renouvellement d''abonnement important', null, 30, 'moyenne'),
    (p_company, 'depassement_budget', 'Dépenses supérieures au budget', null, 0, 'moyenne'),
    (p_company, 'baisse_anormale', 'Baisse anormale de trésorerie (% sur 7 jours)', 20, 7, 'haute'),
    (p_company, 'hausse_fournisseur', 'Augmentation anormale d''un fournisseur (%)', 25, 30, 'moyenne'),
    (p_company, 'prelevement_important', 'Prélèvement important imminent (montant)', 2000, 3, 'moyenne')
  on conflict (company_id, rule_type) do nothing;

  insert into cash.integration_connections (company_id, provider) values
    (p_company, 'pennylane'), (p_company, 'powens'), (p_company, 'bridge'), (p_company, 'ocr')
  on conflict do nothing;
end $$;

-- Création d'un établissement par un utilisateur connecté (il en devient administrateur).
create or replace function cash.create_company(p_name text, p_city text default null, p_siren text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentification requise' using errcode = '42501';
  end if;
  if coalesce(trim(p_name), '') = '' then
    raise exception 'Nom obligatoire';
  end if;
  insert into cash.companies (name, city, siren) values (trim(p_name), p_city, p_siren) returning id into v_id;
  insert into cash.company_members (company_id, user_id, role) values (v_id, (select auth.uid()), 'admin');
  perform cash.seed_default_categories(v_id);
  perform cash.seed_default_settings(v_id);
  return v_id;
end $$;

revoke execute on function cash.seed_default_categories(uuid) from public, anon, authenticated;
revoke execute on function cash.seed_default_settings(uuid) from public, anon, authenticated;
revoke execute on function cash.create_company(text, text, text) from public, anon;
grant execute on function cash.create_company(text, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- RLS : lecture pour tout membre, écriture pour administrateur et dirigeant
-- ---------------------------------------------------------------------
alter table cash.profiles enable row level security;
create policy profiles_select on cash.profiles for select to authenticated
  using (id = (select auth.uid()) or exists (
    select 1 from cash.company_members m1 join cash.company_members m2 on m1.company_id = m2.company_id
    where m1.user_id = (select auth.uid()) and m2.user_id = profiles.id));
create policy profiles_update on cash.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

alter table cash.companies enable row level security;
create policy companies_select on cash.companies for select to authenticated using (cash.has_company_access(id));
create policy companies_update on cash.companies for update to authenticated
  using (cash.is_company_admin(id)) with check (cash.is_company_admin(id));

alter table cash.company_members enable row level security;
create policy members_select on cash.company_members for select to authenticated using (cash.has_company_access(company_id));
create policy members_insert on cash.company_members for insert to authenticated with check (cash.is_company_admin(company_id));
create policy members_update on cash.company_members for update to authenticated
  using (cash.is_company_admin(company_id)) with check (cash.is_company_admin(company_id));
create policy members_delete on cash.company_members for delete to authenticated
  using (cash.is_company_admin(company_id) and user_id <> (select auth.uid()));

do $$
declare t text;
begin
  foreach t in array array[
    'categories', 'bank_accounts', 'bank_transactions', 'suppliers', 'supplier_invoices',
    'supplier_invoice_payments', 'supplier_product_prices', 'subscriptions', 'recurring_expenses',
    'employees', 'payroll_forecasts', 'social_contributions', 'loans', 'loan_installments',
    'vat_periods', 'tax_deadlines', 'investments', 'revenue_targets', 'revenue_daily',
    'forecast_scenarios', 'financial_events', 'cash_forecasts', 'budgets', 'alert_rules', 'alerts',
    'imports', 'sync_logs', 'integration_connections'
  ] loop
    execute format('alter table cash.%I enable row level security', t);
    execute format('create policy %I on cash.%I for select to authenticated using (cash.has_company_access(company_id))', t || '_select', t);
    execute format('create policy %I on cash.%I for insert to authenticated with check (cash.can_write_company(company_id))', t || '_insert', t);
    execute format('create policy %I on cash.%I for update to authenticated using (cash.can_write_company(company_id)) with check (cash.can_write_company(company_id))', t || '_update', t);
    execute format('create policy %I on cash.%I for delete to authenticated using (cash.can_write_company(company_id))', t || '_delete', t);
  end loop;
end $$;

-- Les paramètres de connexion et le journal ne sont modifiables que par un administrateur.
drop policy integration_connections_update on cash.integration_connections;
create policy integration_connections_update on cash.integration_connections for update to authenticated
  using (cash.is_company_admin(company_id)) with check (cash.is_company_admin(company_id));
drop policy sync_logs_delete on cash.sync_logs;

-- Journal d'audit : lecture seule (administrateurs et dirigeants), écrit uniquement par déclencheur.
alter table cash.audit_logs enable row level security;
create policy audit_logs_select on cash.audit_logs for select to authenticated using (cash.can_write_company(company_id));

-- ---------------------------------------------------------------------
-- Stockage des justificatifs (bucket privé, dossier = company_id)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('cash-invoices', 'cash-invoices', false, 10485760,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'text/csv',
        'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do nothing;

-- Premier dossier du chemin = identifiant de l'établissement. Jamais d'erreur de conversion
-- (le stockage est partagé avec une autre application : ses fichiers ne doivent pas être affectés).
create or replace function cash.storage_company(p_name text)
returns uuid language sql immutable set search_path = '' as $$
  select case when split_part(p_name, '/', 1) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
              then split_part(p_name, '/', 1)::uuid end;
$$;
grant execute on function cash.storage_company(text) to authenticated;
create policy cash_invoices_read on storage.objects for select to authenticated
  using (bucket_id = 'cash-invoices' and cash.has_company_access(cash.storage_company(name)));
create policy cash_invoices_write on storage.objects for insert to authenticated
  with check (bucket_id = 'cash-invoices' and cash.can_write_company(cash.storage_company(name)));
create policy cash_invoices_delete on storage.objects for delete to authenticated
  using (bucket_id = 'cash-invoices' and cash.can_write_company(cash.storage_company(name)));

-- Droits explicites (en plus des privilèges par défaut) ; RLS filtre ensuite ligne par ligne.
grant select, insert, update, delete on all tables in schema cash to authenticated;
grant all on all tables in schema cash to service_role;
grant usage, select on all sequences in schema cash to authenticated, service_role;
revoke all on all tables in schema cash from anon;
revoke insert, update, delete on cash.audit_logs from authenticated;
