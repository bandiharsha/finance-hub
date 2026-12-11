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

Rows are mapped to one of the existing bank/card accounts. Reconciliation labels an exact match only when account, date and paise amount match; near matches within one day and ₹1 are suggestions for review. Saved reviews can also pair a bank-side card repayment with its card-statement payment credit, flagging any amount/date variance. Statement checks show parsed counts/totals and running balance arithmetic. A failed tally blocks ledger posting. After saving a review, explicitly select the new rows to post, confirm the transaction classification and category, and choose the related bank/card account for transfers and repayments. Exact ledger matches are never posted again; possible matches are excluded from bulk selection. Paired bank/card repayment rows become one transaction. The selected batch, its balanced journal lines, and row statuses commit atomically, so a validation error leaves the whole batch unchanged. Dashboard balances refresh after a successful post. Scanned/image-only and password-protected PDFs are not supported yet.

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

The ledger module includes posting flows for card purchases, card repayments, and refunds. A repayment debits the card liability and credits the paying bank account; a bank or card refund reduces the matching expense category. Statement batches use the same ledger validation and balance rules as manual entries.

## Accounts and investments

Use **Accounts & cards → Add account** to set up a bank or credit card. Enter its opening balance and the date that balance applies to; card setup also records the limit, statement and due days, and optional repayment bank. Account setup creates a balanced opening-balance journal entry. Existing accounts can be renamed or archived/reactivated from account setup. Archiving keeps history and prevents the account from appearing in new-entry selectors; it does not delete ledger history.

Use **Investments → Add investment** to create or add a contribution to a mutual fund/SIP, stock, ETF, or fixed deposit. Select the paying bank so the contribution posts as a bank asset decrease and an investment asset increase, with one linked investment event. Stock and ETF quantity × buy price must match the contribution to within one paise. Mutual funds can be recorded by contribution amount alone or with units and NAV. Fixed deposits record principal, annual rate, and maturity date. The invested cost is kept separately from consumer expenses, and the portfolio value uses a manually entered per-unit price when available; otherwise it shows cost (or FD principal). Manual prices do not change cost or bank balances.

Investment V1 currently supports contributions/opening fixed deposits and manual valuations. It does not yet support selling/redeeming holdings, live market prices, recurring SIP automation, or projected FD interest. A fixed deposit's displayed value remains principal until interest/accrual support is added.

## V1 status

The app includes the shell, theme switcher, local database, dashboard, account/card setup, manual income, expense, transfer, linked investment contributions and manual portfolio valuations, plus local parsing, review, reconciliation, and explicit ledger posting for the supported PDF formats above. Card statement-cycle management, backup/restore, scheduled items, investment sales/redemptions, live prices, and fuller reporting remain to be implemented.
