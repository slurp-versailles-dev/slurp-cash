# SLURP CASH

Application de pilotage et de prévision de trésorerie de SLURP (Versailles).
Next.js (App Router) · TypeScript · Tailwind · Supabase · Vercel.

## Architecture

| Élément | Emplacement |
|---|---|
| Base de données | Projet Supabase « Suivi Stock Vin », schéma isolé `cash` (le schéma `public` du suivi du vin n'est jamais modifié) |
| Fichiers de factures | Bucket privé `cash-invoices`, chemins `{company_id}/{aaaa-mm}/{uuid}.{ext}`, URL signées de 5 minutes |
| Sécurité | RLS sur toutes les tables `cash` ; rôles Administrateur, Dirigeant, Consultation ; journal d'audit non supprimable |
| Calculs | `src/lib/finance/*` (montants en centimes entiers, dates ISO, jours ouvrés et fériés français) |
| Prévisions | `src/lib/services/{events,forecast,alerts}.ts` : génération des échéances, 3 scénarios, alertes |
| Intégrations | `src/lib/integrations/pennylane.ts` (API v2), `invoice-extraction.ts` (lecture des factures, optionnelle) |
| Tâche quotidienne | `/api/cron/daily` à 4 h 30 UTC (`vercel.json`) : synchro Pennylane, échéances, alertes, archive hebdomadaire |

## Variables d'environnement (Vercel)

Publiques (déjà renseignées) :

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
- `NEXT_PUBLIC_SITE_URL` (adresse de production)

Secrètes, à saisir en type **Sensitive**, jamais dans le code :

| Variable | Rôle | Obligatoire |
|---|---|---|
| `SUPABASE_SECRET_KEY` | Clé secrète Supabase (`sb_secret_…`) : invitations d'utilisateurs, tâche quotidienne | Oui |
| `CRON_SECRET` | Chaîne aléatoire de 16 caractères minimum, protège `/api/cron/daily` | Oui |
| `PENNYLANE_API_TOKEN` | Jeton API Pennylane (Paramètres > Connectivité > Développeurs) | Pour Pennylane |
| `PENNYLANE_COMPANY_ID` | Identifiant de société, seulement pour un jeton multi-sociétés | Non |
| `ANTHROPIC_API_KEY` | Lecture automatique des factures (PDF, photo) | Non |

Sans clé de lecture, l'import de facture fonctionne en saisie manuelle avec le fichier joint.

## Banque (Société Générale)

Les API bancaires DSP2 de la Société Générale sont réservées aux prestataires agréés par l'ACPR (certificats eIDAS). L'application ne demande ni ne stocke aucun identifiant bancaire. Les opérations arrivent par Pennylane (qui est agréé et synchronise déjà le compte) ou par import CSV / Excel du relevé, avec rapprochement des doublons.

## Règles financières appliquées

- HT et TTC séparés ; la TVA n'est jamais ajoutée à un montant TTC.
- Une facture n'est jamais payée automatiquement : paiement saisi, ou rapprochement bancaire confirmé (Pennylane).
- Une facture et son paiement ne sont jamais comptés deux fois dans la prévision.
- Dates de facture, d'échéance et de paiement distinctes ; termes « 30 jours fin de mois », etc.
- Emprunts : capital et intérêts séparés, tableau importable depuis la banque.
- Avoirs gérés en négatif ; encaissements prévisionnels distincts de la trésorerie disponible.
- Données de démonstration marquées « [DÉMO] » et supprimables en un clic (Paramètres > Démo).

## Développement

```bash
npm install
cp .env.example .env.local   # puis remplir
npm run dev
npx vitest run               # tests de calcul
```

Migrations : `supabase/migrations/`. Test des règles d'accès sur un Postgres local : `supabase/tests/10_rls.sql`.
