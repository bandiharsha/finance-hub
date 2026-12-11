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

export interface BalanceCheckpoint {
  id: string;
  accountId: string;
  recordedDate: string;
  actualBalancePaise: number;
  calculatedBalancePaise: number;
  differencePaise: number;
}
