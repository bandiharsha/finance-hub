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
npm test
npm run build
```

## Statement import and reconciliation

Open **Statements** and choose a text-searchable PDF. The browser parses the PDF locally with PDF.js. Finance Hub does not store the original PDF or upload it; after you choose **Save review locally**, the parsed transaction rows, statement totals, and a SHA-256 file fingerprint are saved in this browser's IndexedDB. Importing the exact same file again opens the saved review instead of adding another copy.

The current parser supports these statement layouts:

- Paytm UPI passbook histories (payment counts and paid/received totals).
- ICICI Bank transaction statements (debit/credit rows and running balances).
- SBI Card statements (purchases, fees, payments, statement total due and payment due date).

Rows are mapped to one of the existing bank/card accounts. Reconciliation labels an exact match only when account, date and paise amount match; near matches within one day and ₹1 are suggestions for review. Saved reviews can also pair a bank-side card repayment with its card-statement payment credit, flagging any amount/date variance. Statement checks show parsed counts/totals and running balance arithmetic. Nothing is posted to the ledger automatically; the current screen is a local staging and comparison workflow. Scanned/image-only and password-protected PDFs are not supported yet.

The sample account suggestions follow the requested mapping: ICICI → Bank A, SBI → Bank B, Paytm SBI Rupay → Card A, SBI Card → Card B. Confirm the account selection before saving a review.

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

The app includes the shell, theme switcher, local database, dashboard, account/card views, manual income, expense, transfer, and investment entry, plus local parsing/staging and statement-to-ledger comparison for the supported PDF formats above. Card statement-cycle management, ledger posting from staged statement rows, backup/restore, scheduled items, and full reporting remain to be implemented.
