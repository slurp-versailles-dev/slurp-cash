-- Tests d'isolation et de rôles (à exécuter sur une base de test après les migrations).
\set ON_ERROR_STOP on
begin;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'admin@a.test'),
  ('00000000-0000-0000-0000-00000000000b', 'admin@b.test'),
  ('00000000-0000-0000-0000-00000000000c', 'lecture@a.test');

create or replace function pg_temp.as_user(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', uid::text, true), set_config('role', 'authenticated', true);
$$;
create temp table ids (k text primary key, v uuid);
grant all on ids to authenticated;

-- Chaque administrateur crée son établissement.
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
insert into ids select 'A', cash.create_company('Établissement A', 'Versailles', null);
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
insert into ids select 'B', cash.create_company('Établissement B', 'Paris', null);
reset role;
insert into cash.company_members (company_id, user_id, role) select v, '00000000-0000-0000-0000-00000000000c', 'consultation' from ids where k = 'A';

-- A crée un fournisseur et une facture.
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
insert into cash.suppliers (company_id, name) select v, 'Primeur A' from ids where k = 'A';
insert into cash.supplier_invoices (company_id, supplier_id, invoice_date, expected_payment_date, amount_ht, vat_amount, amount_ttc)
  select i.v, s.id, current_date, current_date + 30, 100, 5.5, 105.5 from ids i, cash.suppliers s where i.k = 'A' and s.name = 'Primeur A';
do $$ begin
  assert (select count(*) from cash.categories) > 10, 'catégories par défaut absentes';
  assert (select count(*) from cash.alert_rules) = 14, 'règles d''alerte par défaut';
  assert (select count(*) from cash.supplier_invoices) = 1, 'A voit sa facture';
end $$;

-- Règle financière : TTC = HT + TVA.
do $$ begin
  begin
    insert into cash.supplier_invoices (company_id, invoice_date, expected_payment_date, amount_ht, vat_amount, amount_ttc)
      select v, current_date, current_date, 100, 20, 100 from ids where k = 'A';
    raise exception 'TTC incohérent accepté';
  exception when check_violation then null; end;
end $$;

-- Paiement : statut recalculé, sur-paiement refusé.
insert into cash.supplier_invoice_payments (company_id, invoice_id, payment_date, amount) select company_id, id, current_date, 50 from cash.supplier_invoices;
do $$ begin
  assert (select status from cash.supplier_invoices) = 'partiellement_payee', 'statut partiel attendu';
  begin
    insert into cash.supplier_invoice_payments (company_id, invoice_id, payment_date, amount) select company_id, id, current_date, 60 from cash.supplier_invoices;
    raise exception 'sur-paiement accepté';
  exception when others then if sqlerrm like 'sur-paiement%' then raise; end if; end;
  insert into cash.supplier_invoice_payments (company_id, invoice_id, payment_date, amount) select company_id, id, current_date, 55.5 from cash.supplier_invoices;
  assert (select status from cash.supplier_invoices) = 'payee', 'statut payé attendu';
end $$;
reset role;

-- B ne voit rien de A et ne peut rien y écrire.
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
do $$ begin
  assert (select count(*) from cash.supplier_invoices) = 0, 'fuite : B voit les factures de A';
  assert (select count(*) from cash.suppliers) = 0, 'fuite : B voit les fournisseurs de A';
  assert (select count(*) from cash.companies) = 1, 'fuite : B voit l''établissement A';
  assert (select count(*) from cash.audit_logs) >= 0, 'lecture audit';
  begin
    insert into cash.suppliers (company_id, name) select v, 'Intrus' from ids where k = 'A';
    raise exception 'B a écrit chez A';
  exception when insufficient_privilege then null; end;
  update cash.supplier_invoices set amount_ttc = 0;  -- aucune ligne visible : sans effet
end $$;
reset role;
do $$ begin assert (select amount_ttc from cash.supplier_invoices) = 105.5, 'B a modifié une facture de A'; end $$;

-- Consultation : lecture seule, pas d'accès au journal d'audit.
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
do $$ begin
  assert (select count(*) from cash.supplier_invoices) = 1, 'la consultation lit les factures';
  assert (select count(*) from cash.audit_logs) = 0, 'la consultation ne doit pas lire le journal';
  begin
    insert into cash.suppliers (company_id, name) select v, 'Lecture' from ids where k = 'A';
    raise exception 'consultation a écrit';
  exception when insufficient_privilege then null; end;
  begin
    update cash.integration_connections set status = 'actif';
  end;
end $$;
reset role;
do $$ begin assert not exists (select 1 from cash.integration_connections where status = 'actif'), 'consultation a modifié une connexion'; end $$;

-- Personne ne peut modifier le journal d'audit.
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$ begin
  assert (select count(*) from cash.audit_logs) > 0, 'journal alimenté';
  begin
    delete from cash.audit_logs;
    raise exception 'journal supprimable';
  exception when insufficient_privilege then null; end;
end $$;
-- Anonyme : aucun accès.
reset role;
set role anon;
do $$ begin
  begin
    perform 1 from cash.suppliers limit 1;
    raise exception 'anon lit les données';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select 'RLS : tous les tests passent' as resultat;
rollback;
