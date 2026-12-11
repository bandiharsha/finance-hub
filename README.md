# Finance Hub V1

A local-first personal finance tracker. The V1 foundation uses React + TypeScript + Vite, Dexie/IndexedDB, and a balanced ledger. No bank credentials or financial records are sent to a server.

## Run locally

```bash
npm install
npm run dev
```

## Build

```bash
npm run typecheck
npm run build
```

## Important deployment note

For a GitHub Pages project site, set `base` in `vite.config.ts` to `"/REPOSITORY_NAME/"`, then deploy the `dist` directory with GitHub Actions. Do not commit real statements, exported backups, credentials, or personal financial data.

## Accounting invariants

- Money is stored as integer paise.
- Every posted transaction must have balanced debit and credit postings.
- Transfers between owned bank accounts are not expenses.
- Card purchases create an expense and a card liability.
- Card repayments settle the liability and do not create a second expense.
- Investment contributions are tracked separately from consumption expenses.
- Statement imports are staged for review; never silently overwrite manual records.

## V1 status

This initial implementation includes the app shell, theme switcher, local database schema, ledger posting helpers, dashboard, account/card views, and manual transaction entry. PDF statement parsing, reconciliation review, backup/restore, scheduled items, and full reporting are planned next.

