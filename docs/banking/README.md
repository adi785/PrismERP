# Prism Bank Intelligence

Prism Bank Intelligence imports CSV bank statements, maps each bank account to an existing PrismERP Asset ledger, suggests matches to existing vouchers, and records accountant-confirmed reconciliation links.

## Scope of this release

- CSV statement import (maximum 5 MB and 10,000 transaction rows).
- Header aliases for common bank exports: transaction date, narration/description, reference/UTR/cheque number, debit/withdrawal and credit/deposit.
- Amount plus Dr/Cr type is supported when separate debit/credit columns are not supplied.
- Strict row validation: an import is blocked when any non-empty transaction row is invalid.
- SHA-256 file fingerprinting and per-account duplicate-file protection.
- Exact-amount, direction-aware match suggestions within a three-day date window.
- Manual confirmation and removal of a confirmed match.
- CSV export of the reconciliation view.
- No voucher, ledger balance, inventory, or bank balance is created or modified by this module.

## Database setup

The cloud-backed module requires the additive migration:

`backend/supabase/migrations/20261204000100_banking_reconciliation.sql`

Review the migration against the target Supabase project before applying it. Apply it first to a non-production project using the Supabase CLI or SQL editor, then deploy through the normal reviewed database release process.

The migration creates:

- `bank_accounts`
- `bank_statements`
- `bank_statement_lines`
- `import_bank_statement(...)` transactional import function
- `match_bank_statement_line(...)` validated matching function

The migration uses the repository's currently documented ownership model: `companies.owner_id = auth.uid()`. This is intentionally owner-only. It does not invent an employee/company-membership relation. If a deployed project uses a different membership model, update and review the RLS policies before rollout.

The migration does not store full bank account numbers, login credentials, or original statement files. It stores only the bank name, account label, optional last four digits, file name/fingerprint, and normalized transaction rows.

## Using the module

1. Create an Asset ledger whose group/name identifies it as a bank account.
2. Open **Banking** in the PrismERP navigation and link the bank ledger.
3. Export a CSV statement from the bank portal and import it.
4. Review the parsed transaction preview. Any invalid row blocks the whole import.
5. Review exact-amount suggestions. Confirm each match manually.
6. Export the reconciliation table for review or audit support.

## Matching rules

The statement direction is interpreted from the bank's perspective:

- A bank **credit** increases the bank Asset ledger and matches a voucher debit on that ledger.
- A bank **debit** decreases the bank Asset ledger and matches a voucher credit on that ledger.

A suggestion requires an exact amount in paise, a compatible direction, and a date difference of no more than three calendar days. Reference similarity increases the suggestion score. Equally ranked suggestions are flagged for manual selection. The UI never auto-confirms a match.

The database function and trigger repeat the company, ledger, amount, direction, and date checks. A voucher can be linked to only one statement line per company.

## Limitations and safe rollout

- This initial release accepts CSV only; PDF, XLS/XLSX, direct bank APIs, and open-banking integrations are not included.
- Split/combined payments, bank charges, interest, cheque clearance timing, forex and bank-side fees are not auto-matched. They remain unmatched for accountant review.
- Suggestions use the voucher data already loaded by the current ERP store. For very large ledgers, a paginated server-side candidate query should be added before broad deployment.
- Only company owners can access the new tables under the current repository ownership model. Employee membership permissions need an independently reviewed membership schema.
- Local demo mode stores sample banking data in browser local storage. It is not shared, backed up, or suitable for real bank records.
- Imported statement data is financially sensitive. Enable it only for companies whose data-handling policy permits storing bank transaction descriptions and references in the connected Supabase project.
- The migration is not automatically applied by the frontend. No production migration or data change is performed by the application.
