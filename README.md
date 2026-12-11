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

## Ledger foundation

The IndexedDB schema upgrade journals each non-zero opening balance against opening-balance equity. Account balances are then calculated from postings, so opening balances and later activity use the same ledger path. Posting writes validate positive integer paise, balanced debit and credit totals, account references, and transaction-specific rules before saving the transaction and its postings atomically.

The ledger module includes posting flows for card purchases, card repayments, and refunds. A repayment debits the card liability and credits the paying bank account; a refund credits the original expense category. The current entry form does not yet expose these flows.

## V1 status

The starter includes the app shell, theme switcher, local database, dashboard, account/card views, and manual income, expense, transfer, and investment entry. Card statement cycles and due dates, the card purchase and repayment UI, PDF statement parsing, reconciliation review, backup/restore, scheduled items, and full reporting remain to be implemented.
