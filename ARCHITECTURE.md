# PrismERP - Detailed Architecture Documentation

## System Overview

PrismERP is a full-stack ERP system built on modern web technologies. This document provides technical deep-dives into the architecture, data flow, and integration patterns.

---

## Table of Contents

1. [Frontend Architecture](#frontend-architecture)
2. [Backend Architecture](#backend-architecture)
3. [Data Flow](#data-flow)
4. [State Management](#state-management)
5. [API Integration](#api-integration)
6. [Security Architecture](#security-architecture)
7. [Deployment Architecture](#deployment-architecture)

---

## Frontend Architecture

### Technology Stack

- **Framework**: React 18.3.1 (Hooks-based)
- **Language**: TypeScript 5.8.2
- **Build Tool**: Vite 6.2.0
- **State**: React hooks and component state (no Zustand dependency is declared in `package.json`)
- **UI**: Tailwind utility classes loaded from the Tailwind CDN in `index.html` (not a bundled Tailwind build)
- **Icons**: Lucide React
- **Charts**: Recharts
- **HTTP Client**: Supabase JS Client

### Component Hierarchy

```
App.tsx (Root Container)
├── ErrorBoundary (Error Handling)
├── Sidebar Navigation
│   ├── NavGroup (Grouped Navigation)
│   └── NavItem (Individual Menu Items)
├── Main Header
│   ├── Quick Actions Menu
│   └── Command Palette Toggle
├── Main Content (Dynamic)
│   ├── Dashboard
│   ├── LedgerList
│   ├── StockList
│   ├── VoucherEntry
│   ├── Billing
│   ├── Purchases
│   ├── ProductReturns
│   ├── DayBook
│   ├── Reports
│   ├── TaxCenter
│   ├── StockAdjustment
│   ├── ImportCenter
│   └── AIAnalyst
├── FloatingAssistant (AI Chat)
└── CommandPalette (Search & Navigation)
```

---

## Backend Architecture

### Supabase Infrastructure

Multi-tenant architecture with company-level data isolation and Row-Level Security (RLS).

#### Database Tables:
- `companies` - Organization management
- `users` - User profiles and roles
- `ledgers` - Chart of accounts
- `vouchers` - Transaction records
- `stock_items` - Inventory catalog
- `inventory_movements` - Stock tracking
- `batch_tracking` - Batch/Serial management

#### Authentication
- Email/password based with Supabase Auth
- JWT tokens for session management
- Automatic token refresh

---

## API Endpoints

### Supabase data access

The browser application uses `@supabase/supabase-js` from `src/services/supabase.ts` to authenticate and query the configured Supabase project. The client exposes Supabase Auth and PostgREST APIs; the repository does not define a separate custom REST server for the listed ERP resources. The Gemini proxy is a Supabase Edge Function at `/functions/v1/gemini-proxy`.

### Edge Functions

`/functions/v1/gemini-proxy` is the tracked AI gateway for financial analysis, assistant chat, and invoice extraction.

- Requires an authenticated Supabase user JWT (`verify_jwt = true`) and validates the session with Supabase Auth.
- Reads `GEMINI_API_KEY` only from Supabase function secrets; the key is never injected into the Vite bundle.
- Applies action-specific input validation, bounded history/context, image MIME/size limits, and fixed server-side system instructions.
- AI output is advisory. Invoice extraction only pre-fills a draft and must be reviewed before the user saves it.

Database migration files and the previously documented `analyze-financials`, `forecast-trends`, and `detect-anomalies` functions are not currently tracked in this repository.

---

## Security Architecture

### Authentication Flow
1. User credentials validation
2. JWT token issuance
3. Session creation
4. Company data initialization
5. Authenticated user access

### Authorization
- Role-Based Access Control (RBAC)
- Row-Level Security (RLS) policies
- Multi-tenant data isolation
- Gemini API key stored only as a Supabase Edge Function secret; never bundled by Vite

### Data Protection
- Supabase Auth persists and refreshes browser sessions through the configured Supabase client.
- The frontend contains a Supabase publishable/anon key; it is not a service-role credential. Database authorization must be enforced by verified RLS policies.
- Gemini credentials are stored as Edge Function secrets, not frontend variables.
- Encryption-at-rest algorithms, TLS versions, backup guarantees, and application-wide audit logging are provider/deployment properties that are not established by this repository. Verify them against the deployed Supabase/Vercel configuration before making compliance or security claims.

---

## Deployment Architecture

### Frontend (Vercel)
- Automatic deployment on git push
- CDN distribution (49+ regions)
- SSL certificate management
- Environment variable injection

### Backend (Supabase)
- PostgreSQL database
- Real-time subscriptions
- Edge Functions (Deno)
- Automatic backups (24/7)
- DDoS protection

---

## Performance Optimization

### Frontend
- Code splitting with lazy loading
- Tailwind CSS optimization
- Tree-shaking unused code
- Component memoization

### Backend
- Database indexing
- Query optimization
- Connection pooling
- Response caching

---

## Future Enhancements

1. Offline support with Service Workers
2. Mobile application (React Native)
3. Advanced ML-based predictions
4. Third-party integration APIs
5. Webhook support
6. Multi-currency full support
7. Advanced audit trails

---

**For more details, see README.md**