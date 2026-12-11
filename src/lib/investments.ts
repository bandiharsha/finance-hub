import { db, type FinanceDatabase } from "../db";
import { makePosting, postTransactions } from "./ledger";
import type { FinanceTransaction, InvestmentAsset, InvestmentEvent, InvestmentKind } from "../types";

export type InvestmentPurchaseInput = {
  id?: string;
  transactionId?: string;
  investmentId?: string;
  newInvestment?: { id?: string; name: string; kind: InvestmentKind; symbol?: string };
  date: string;
  bankAccountId: string;
  amountPaise: number;
  quantityMilli?: number;
  unitPricePaise?: number;
  annualRateBps?: number;
  maturityDate?: string;
};

function isValidDate(value: string) {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function calculatePricedAmountPaise(quantityMilli: number, unitPricePaise: number) {
  const product = quantityMilli * unitPricePaise;
  if (!Number.isSafeInteger(product)) throw new Error("The quantity and unit price are too large to calculate safely.");
  return Math.round(product / 1000);
}

/** Posts the bank movement, investment asset, and holding event atomically. */
export async function recordInvestmentPurchase(input: InvestmentPurchaseInput, database: FinanceDatabase = db) {
  if (!Number.isSafeInteger(input.amountPaise) || input.amountPaise <= 0) throw new Error("Enter an investment amount greater than zero.");
  if (!isValidDate(input.date)) throw new Error("Choose a valid investment date.");
  if ((!input.newInvestment && !input.investmentId) || (input.newInvestment && input.investmentId)) throw new Error("Choose an existing investment or enter a new one.");
  const bank = await database.accounts.get(input.bankAccountId);
  if (!bank || bank.kind !== "bank" || !bank.isActive) throw new Error("Choose an active bank account for this investment.");
  const category = await database.categories.where("kind").equals("investment").first();
  if (!category) throw new Error("Add an investment category before recording contributions.");
  const kind = input.newInvestment?.kind ?? (await database.investments.get(input.investmentId!))?.kind;
  if (!kind) throw new Error("The selected investment could not be found.");
  let amountPaise = input.amountPaise;
  if (kind === "stock" || kind === "etf") {
    if (!Number.isSafeInteger(input.quantityMilli) || (input.quantityMilli ?? 0) <= 0 || !Number.isSafeInteger(input.unitPricePaise) || (input.unitPricePaise ?? 0) <= 0) {
      throw new Error("Enter a valid share quantity and buy price.");
    }
    const pricedAmount = calculatePricedAmountPaise(input.quantityMilli!, input.unitPricePaise!);
    if (Math.abs(pricedAmount - input.amountPaise) > 1) throw new Error("Investment amount must match quantity multiplied by buy price (to within one paise).");
    amountPaise = pricedAmount;
  } else if (kind === "fixed_deposit") {
    if (!Number.isInteger(input.annualRateBps) || (input.annualRateBps ?? 0) <= 0 || !input.maturityDate || !isValidDate(input.maturityDate) || input.maturityDate <= input.date) {
      throw new Error("Enter a valid annual rate and a maturity date after the FD start date.");
    }
  } else if ((input.quantityMilli === undefined) !== (input.unitPricePaise === undefined)) {
    throw new Error("Enter both units and NAV, or leave both blank to record contribution value only.");
  } else if (input.quantityMilli !== undefined && (!Number.isSafeInteger(input.quantityMilli) || input.quantityMilli <= 0 || !Number.isSafeInteger(input.unitPricePaise) || (input.unitPricePaise ?? 0) <= 0)) {
    throw new Error("Enter valid fund units and NAV.");
  } else if (input.quantityMilli !== undefined && Math.abs(calculatePricedAmountPaise(input.quantityMilli, input.unitPricePaise!) - input.amountPaise) > 1) {
    throw new Error("Investment amount must match units multiplied by NAV (to within one paise).");
  }

  const transactionId = input.transactionId ?? crypto.randomUUID();
  const investmentId = input.investmentId ?? input.newInvestment?.id ?? crypto.randomUUID();
  const asset: InvestmentAsset | undefined = input.newInvestment ? {
    id: investmentId, name: input.newInvestment.name.trim(), kind: input.newInvestment.kind,
    ...(input.newInvestment.symbol?.trim() ? { symbol: input.newInvestment.symbol.trim().toUpperCase() } : {})
  } : undefined;
  if (asset && (!asset.name || asset.name.length > 120)) throw new Error("Enter an investment name between 1 and 120 characters.");
  const transaction: FinanceTransaction = {
    id: transactionId, date: input.date, description: asset?.name ? `${kind === "fixed_deposit" ? "FD" : "Investment"} · ${asset.name}` : `Investment · ${investmentId}`,
    kind: "investment", amountPaise, categoryId: category.id, sourceAccountId: bank.id, entrySource: "manual", status: "posted", createdAt: new Date().toISOString()
  };
  const event: InvestmentEvent = {
    id: transactionId, transactionId, investmentId, kind: kind === "fixed_deposit" ? "fd_open" : "purchase", date: input.date, amountPaise,
    ...(input.quantityMilli !== undefined ? { quantityMilli: input.quantityMilli } : {}),
    ...(input.unitPricePaise !== undefined ? { unitPricePaise: input.unitPricePaise } : {}),
    ...(kind === "fixed_deposit" ? { annualRateBps: input.annualRateBps, maturityDate: input.maturityDate } : {})
  };
  await postTransactions([{
    transaction,
    postings: [makePosting(undefined, `assets:investment:${investmentId}`, "debit", amountPaise), makePosting(bank.id, "assets:bank", "credit", amountPaise)]
  }], [], { ...(asset ? { asset } : {}), event });
  return { transaction, event, ...(asset ? { asset } : {}) };
}

export async function updateInvestmentPrice(investmentId: string, pricePaisePerUnit: number, priceAsOf: string, database: FinanceDatabase = db) {
  if (!Number.isSafeInteger(pricePaisePerUnit) || pricePaisePerUnit <= 0) throw new Error("Enter a valid unit price in integer paise.");
  if (!isValidDate(priceAsOf)) throw new Error("Choose a valid price date.");
  const asset = await database.investments.get(investmentId);
  if (!asset || asset.kind === "fixed_deposit") throw new Error("Choose an investment with a per-unit price.");
  await database.investments.update(investmentId, { latestPricePaisePerUnit: pricePaisePerUnit, priceAsOf });
}

export async function calculateInvestmentHoldings(database: FinanceDatabase = db) {
  const [assets, events] = await Promise.all([database.investments.toArray(), database.investmentEvents.toArray()]);
  return assets.map(asset => {
    const activity = events.filter(event => event.investmentId === asset.id);
    const investedPaise = activity.reduce((sum, event) => sum + event.amountPaise, 0);
    const quantityMilli = activity.reduce((sum, event) => sum + (event.quantityMilli ?? 0), 0);
    const pricePaisePerUnit = asset.latestPricePaisePerUnit;
    const currentValuePaise = asset.kind === "fixed_deposit" || quantityMilli === 0 || pricePaisePerUnit === undefined
      ? investedPaise : Math.round(quantityMilli * pricePaisePerUnit / 1000);
    const valuationBasis = asset.kind === "fixed_deposit" ? "principal" as const : pricePaisePerUnit === undefined ? "cost" as const : "manual price" as const;
    return { asset, events: activity, investedPaise, quantityMilli, currentValuePaise, pricePaisePerUnit, priceAsOf: asset.priceAsOf, valuationBasis };
  }).sort((a, b) => a.asset.name.localeCompare(b.asset.name));
}
