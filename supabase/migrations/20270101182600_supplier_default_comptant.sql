-- Un nouveau fournisseur est payé comptant par défaut (les fiches existantes ne changent pas).
alter table cash.suppliers alter column payment_term set default 'comptant';
