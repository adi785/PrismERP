# Backend

PrismERP uses Supabase for authentication, PostgreSQL data access, and the Gemini Edge Function proxy.

## Tracked structure

```
backend/supabase/
├── config.toml
├── functions/
│   ├── _shared/
│   │   ├── aiProxy.js
│   │   ├── aiProxy.test.js
│   │   ├── requestBody.js
│   │   └── requestBody.test.js
│   └── gemini-proxy/
│       └── index.ts
└── migrations/
    └── 20261204000100_banking_reconciliation.sql
```

The tracked migration is an additive schema change for bank-account metadata, imported statement metadata and lines, owner-scoped RLS policies, and bank reconciliation RPCs. It is **not** a complete historical schema baseline for the existing ERP tables. The frontend still relies on an already-provisioned Supabase schema, including companies, ledgers, vouchers, voucher entries, and inventory tables.

Before applying the banking migration to any environment, verify that its referenced tables, columns, types, ownership model, and existing RLS policies match that environment. In particular, it assumes `companies.owner_id`, company-scoped ledgers and vouchers, and the referenced voucher-entry columns. Do not treat this single migration as proof that a fresh project can be provisioned from scratch.

## Gemini Edge Function

Deploy from the repository root (or adjust paths for your Supabase CLI working directory):

```bash
supabase login
supabase link --project-ref <your-project-ref>
supabase secrets set GEMINI_API_KEY=<your-gemini-api-key>
supabase functions deploy gemini-proxy
```

`GEMINI_API_KEY` must be stored as a Supabase function secret. Never place it in frontend code, a `VITE_` variable, or Vite's `define` configuration.

The function keeps `verify_jwt = true` and independently verifies the caller's user session with Supabase Auth. The shared proxy validates supported actions and payload sizes, bounds streamed request bodies, restricts invoice image MIME types, and avoids returning raw Gemini provider errors. Invoice extraction is advisory: extracted values must be reviewed before saving.

The default CORS allowlist contains `https://prism-erp.vercel.app`, `http://localhost:3000`, and `http://localhost:5173`. Configure `AI_ALLOWED_ORIGINS` as a comma-separated function secret when additional trusted origins are required.

## Local validation

The repository uses Node's built-in test runner for the shared Edge Function helpers:

```bash
node --test backend/supabase/functions/_shared/*.test.js
npm test
npm run typecheck
npm run build
```

The root CI workflow runs the frontend typecheck, complete Node test suite, and production build. The SQL migration is not exercised by those Node tests; validate it against a disposable Supabase project with the expected prerequisite schema and test both authorized and unauthorized company access before deployment.

## Database and RLS status

The repository contains one feature migration, not the full deployed database history. Existing frontend tables and their complete RLS policy set are not yet reproducible from this repository. Capture and review the deployed schema and policies before implementing database-wide transactional voucher posting or claiming fresh-install support.

Never use a service-role key in the browser, weaken RLS to work around a permission failure, or run unreviewed schema changes against production.
