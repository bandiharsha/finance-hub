export type AccountKind = "bank" | "credit_card" | "cash" | "investment";
export type TransactionKind = "opening_balance" | "income" | "expense" | "refund" | "transfer" | "card_purchase" | "card_payment" | "investment";
export type PostingSide = "debit" | "credit";

export interface FinancialAccount {
  id: string;
  name: string;
  institution: string;
  kind: AccountKind;
  openingBalancePaise: number;
  openingDate: string;
  creditLimitPaise?: number;
  isActive: boolean;
  createdAt: string;
}

export interface Category {
  id: string;
  name: string;
  kind: "income" | "expense" | "investment";
  color: string;
}

export interface FinanceTransaction {
  id: string;
  date: string;
  description: string;
  kind: TransactionKind;
  amountPaise: number;
  categoryId?: string;
  sourceAccountId?: string;
  destinationAccountId?: string;
  notes?: string;
  entrySource: "manual" | "statement";
  status: "posted" | "reversed";
  createdAt: string;
}

export interface LedgerPosting {
  id: string;
  transactionId: string;
  /** Present when this line belongs to a tracked bank, card, cash, or investment account. */
  accountId?: string;
  ledgerAccount: string;
  side: PostingSide;
  amountPaise: number;
}

export interface CardProfile {
  accountId: string;
  statementDay: number;
  dueDay: number;
  paymentAccountId?: string;
  creditLimitPaise: number;
}

export type InvestmentKind = "mutual_fund" | "stock" | "etf" | "fixed_deposit" | "nps";
export interface InvestmentAsset {
  id: string;
  name: string;
  kind: InvestmentKind;
  symbol?: string;
  latestPricePaisePerUnit?: number;
  priceAsOf?: string;
}

export interface InvestmentEvent {
  id: string;
  transactionId: string;
  investmentId: string;
  kind: "purchase" | "fd_open" | "opening_import";
  date: string;
  amountPaise: number;
  quantityMilli?: number;
  unitPricePaise?: number;
  annualRateBps?: number;
  maturityDate?: string;
}

export interface BalanceCheckpoint {
  id: string;
  accountId: string;
  recordedDate: string;
  actualBalancePaise: number;
  calculatedBalancePaise: number;
  differencePaise: number;
}

export interface StatementTotals {
  debitsPaise: number;
  creditsPaise: number;
  openingBalancePaise?: number;
  closingBalancePaise?: number;
  statementDuePaise?: number;
  cardPreviousBalancePaise?: number;
  cardPaymentsPaise?: number;
  cardPurchasesPaise?: number;
  cardFeesPaise?: number;
  minimumDuePaise?: number;
  paymentDueDate?: string;
}

export interface StatementImportRecord {
  id: string;
  fileHash: string;
  filename: string;
  format: "paytm-upi" | "icici-bank" | "sbi-card";
  issuer: string;
  periodStart?: string;
  periodEnd?: string;
  importedAt: string;
  rowCount: number;
  totals: StatementTotals;
  checks: Array<{ label: string; expected: string; actual: string; differencePaise?: number; passed: boolean; detail?: string }>;
}

export interface StagedStatementRow {
  id: string;
  importId: string;
  statementRowId: string;
  date: string;
  description: string;
  amountPaise: number;
  direction: "debit" | "credit";
  accountKey: string;
  accountLabel: string;
  accountKind: "bank" | "credit_card";
  suggestion: TransactionKind;
  balancePaise?: number;
  mappedAccountId: string;
  status: "staged" | "matched" | "ignored" | "posted";
  matchedTransactionId?: string;
  postingKind?: Exclude<TransactionKind, "opening_balance">;
  postingCategoryId?: string;
  relatedAccountId?: string;
  approvedForPosting?: boolean;
}
