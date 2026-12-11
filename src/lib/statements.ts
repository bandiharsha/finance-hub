import type { StatementTotals, TransactionKind } from "../types";

export interface PdfRun { x: number; text: string }
export interface PdfLine { y: number; items: PdfRun[]; text: string }
export type StatementFormat = "paytm-upi" | "icici-bank" | "sbi-card";
export interface StatementRow {
  id: string;
  date: string;
  description: string;
  amountPaise: number;
  direction: "debit" | "credit";
  accountKey: string;
  accountLabel: string;
  accountKind: "bank" | "credit_card";
  suggestion: TransactionKind;
  balancePaise?: number;
}
export interface StatementCheck {
  label: string;
  expected: string;
  actual: string;
  differencePaise?: number;
  passed: boolean;
  detail?: string;
}
export interface ParsedStatement {
  format: StatementFormat;
  issuer: string;
  periodStart?: string;
  periodEnd?: string;
  rows: StatementRow[];
  sources: Array<{ key: string; label: string; kind: "bank" | "credit_card" }>;
  checks: StatementCheck[];
  totals: StatementTotals;
}

const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
function amountPaise(value: string) {
  const normalized = value.replace(/,/g, "").trim();
  const [rupees, fraction = ""] = normalized.split(".");
  const amount = Number(rupees) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(amount) ? amount : undefined;
}
function formatPaise(value: number | undefined) {
  return value === undefined ? "Not stated" : `₹${(value / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
function currencyValues(text: string) {
  return [...text.matchAll(/(?<![\d.])((?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2})(?!\d)/g)].map(match => amountPaise(match[1])!).filter(Number.isFinite);
}
function makeDate(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month || date.getUTCDate() !== day) return undefined;
  return date.toISOString().slice(0, 10);
}
function parseLongDate(value: string) {
  const match = value.match(/^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{2,4})$/);
  if (!match) return undefined;
  const month = MONTHS[match[2].toLowerCase()];
  if (month === undefined) return undefined;
  const rawYear = Number(match[3]);
  return makeDate(rawYear < 100 ? 2000 + rawYear : rawYear, month, Number(match[1]));
}
function parsePaytmPeriod(text: string) {
  const match = text.match(/(\d{1,2})\s+([A-Za-z]{3})['’]?(\d{2,4})?\s*-\s*(\d{1,2})\s+([A-Za-z]{3})['’]?(\d{2,4})/i);
  if (!match) return {};
  const endYear = Number(match[6]) < 100 ? 2000 + Number(match[6]) : Number(match[6]);
  const startYear = match[3] ? Number(match[3]) < 100 ? 2000 + Number(match[3]) : Number(match[3]) : endYear;
  const start = makeDate(startYear, MONTHS[match[2].toLowerCase()], Number(match[1]));
  const end = makeDate(endYear, MONTHS[match[5].toLowerCase()], Number(match[4]));
  return { periodStart: start, periodEnd: end };
}
function cleanDescription(value: string) {
  return value.replace(/\s+/g, " ").replace(/^\s*\d{1,2}\s+[A-Za-z]{3}\s*/, "").trim().slice(0, 240);
}
function lineRun(line: PdfLine, test: (item: PdfRun) => boolean) { return line.items.find(test)?.text.trim(); }
function lineAccountRun(line: PdfLine) { return line.items.filter(item => item.x >= 375 && item.x < 495).map(item => item.text).join(" "); }
function rowId(format: string, index: number, date: string, amount: number) { return `${format}-${index}-${date}-${amount}`; }
function addCheck(label: string, expected: number, actual: number, detail?: string, tolerancePaise = 0): StatementCheck {
  const difference = actual - expected;
  return { label, expected: formatPaise(expected), actual: formatPaise(actual), differencePaise: difference, passed: Math.abs(difference) <= tolerancePaise, ...(detail ? { detail } : {}) };
}
function addCountCheck(label: string, expected: number, actual: number): StatementCheck {
  return { label, expected: String(expected), actual: String(actual), passed: actual === expected };
}

export function parseFinanceStatement(pages: PdfLine[][]): ParsedStatement {
  const text = pages.map(page => page.map(line => line.text).join("\n")).join("\n");
  if (/Paytm Statement for/i.test(text) && /Passbook Payments History/i.test(text)) return parsePaytm(pages, text);
  if (/Statement of Transactions in Account no\./i.test(text) && /ICICI BANK/i.test(text)) return parseIcici(pages, text);
  if (/GSTIN of SBI Card/i.test(text) && /Total Amount Due/i.test(text)) return parseSbiCard(pages, text);
  throw new Error("This PDF format is not supported yet. Use a text-searchable Paytm UPI, ICICI Bank transaction, or SBI Card statement.");
}

function parsePaytm(pages: PdfLine[][], text: string): ParsedStatement {
  const period = parsePaytmPeriod(text);
  if (!period.periodEnd) throw new Error("Paytm statement dates could not be read. Check that this is an original text PDF.");
  const rows: StatementRow[] = [];
  let previousDate = "9999-12-31";
  for (const page of pages) for (const line of page) {
    const dateText = lineRun(line, item => item.x < 70 && /^\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)$/i.test(item.text.trim()));
    const amountText = lineRun(line, item => item.x >= 480 && /[+-]\s*(?:Rs\.?\s*)?[\d,]+(?:\.\d{1,2})?/i.test(item.text));
    if (!dateText || !amountText) continue;
    const dateBits = dateText.match(/^(\d{1,2})\s+([A-Za-z]{3})$/)!;
    let year = Number(period.periodEnd.slice(0, 4));
    let date = makeDate(year, MONTHS[dateBits[2].toLowerCase()], Number(dateBits[1]));
    while (date && date > previousDate) { year--; date = makeDate(year, MONTHS[dateBits[2].toLowerCase()], Number(dateBits[1])); }
    if (!date || date < (period.periodStart ?? "0000-01-01") || date > period.periodEnd) continue;
    previousDate = date;
    const parsedAmount = amountText.match(/([+-])\s*(?:Rs\.?\s*)?([\d,]+(?:\.\d{1,2})?)/i);
    if (!parsedAmount) continue;
    const amount = amountPaise(parsedAmount[2]);
    if (!amount || amount <= 0) continue;
    const accountText = lineAccountRun(line);
    const isCard = /SBI\s*Rupay|Credit\s*Card/i.test(accountText);
    const accountKey = isCard ? "paytm-rupay" : /State\s*Bank|Of\s*India/i.test(accountText) ? "paytm-sbi-bank" : "paytm-unknown";
    const direction = parsedAmount[1] === "-" ? "debit" : "credit";
    const description = cleanDescription(line.items.filter(item => item.x >= 65 && item.x < 300).map(item => item.text).join(" ")) || "Paytm transaction";
    const suggestion: TransactionKind = isCard && direction === "debit" ? "card_purchase" : direction === "credit" ? "income" : /money sent|transfer/i.test(description) ? "transfer" : "expense";
    rows.push({ id: rowId("paytm", rows.length, date, amount), date, description, amountPaise: amount, direction, accountKey,
      accountLabel: isCard ? "SBI Rupay Credit Card" : "State Bank of India", accountKind: isCard ? "credit_card" : "bank", suggestion });
  }
  const totalLine = pages[0].find(line => /Total Money Paid/i.test(line.text));
  const allLines = pages.flat();
  const summaryAnchor = allLines.findIndex(line => /Total Money Paid/i.test(line.text));
  const summaryText = allLines.slice(Math.max(0, summaryAnchor), summaryAnchor + 3).map(line => line.text).join(" ");
  const paidMatch = summaryText.match(/Total Money Paid[\s\S]{0,120}?[-−]\s*Rs\.?\s*([\d,]+(?:\.\d{1,2})?)/i);
  const receivedMatch = summaryText.match(/Total Money Received[\s\S]{0,120}?\+\s*Rs\.?\s*([\d,]+(?:\.\d{1,2})?)/i);
  const countMatch = text.match(/(\d+)\s+Payments?\s+made\s+(\d+)\s+Payments?\s+received/i);
  const paid = paidMatch ? amountPaise(paidMatch[1]) : undefined;
  const received = receivedMatch ? amountPaise(receivedMatch[1]) : undefined;
  const debits = rows.filter(row => row.direction === "debit").reduce((sum, row) => sum + row.amountPaise, 0);
  const credits = rows.filter(row => row.direction === "credit").reduce((sum, row) => sum + row.amountPaise, 0);
  const unknownSources = rows.filter(row => row.accountKey === "paytm-unknown").length;
  const checks = [
    ...(paid !== undefined ? [addCheck("Payments total", paid, debits)] : []),
    ...(received !== undefined ? [addCheck("Money received total", received, credits)] : []),
    ...(countMatch ? [addCountCheck("Payments made count", Number(countMatch[1]), rows.filter(row => row.direction === "debit").length), addCountCheck("Payments received count", Number(countMatch[2]), rows.filter(row => row.direction === "credit").length)] : []),
    addCountCheck("Unrecognized source accounts", 0, unknownSources)
  ];
  if (totalLine && (paid === undefined || received === undefined || !countMatch)) throw new Error("Paytm statement totals could not be read reliably. No rows were imported.");
  return { format: "paytm-upi", issuer: "Paytm UPI", ...period, rows,
    sources: [{ key: "paytm-sbi-bank", label: "State Bank of India", kind: "bank" }, { key: "paytm-rupay", label: "SBI Rupay Credit Card", kind: "credit_card" }, ...(unknownSources ? [{ key: "paytm-unknown", label: "Unrecognized Paytm account", kind: "bank" as const }] : [])], checks,
    totals: { debitsPaise: debits, creditsPaise: credits } };
}

function parseIcici(pages: PdfLine[][], text: string): ParsedStatement {
  const rows: StatementRow[] = [];
  const serialNumbers: number[] = [];
  for (const page of pages) {
    let pageEnded = false;
    for (const line of page) {
    if (/www\.icici|never share|sincerely|team icici|legends for transactions/i.test(line.text)) { pageEnded = true; continue; }
    if (pageEnded) continue;
    const dateRun = lineRun(line, item => item.x < 160 && /^\d{2}\.\d{2}\.\d{4}$/.test(item.text.trim()));
    if (dateRun) {
      const [day, month, year] = dateRun.split(".").map(Number);
      const date = makeDate(year, month - 1, day);
      if (!date) continue;
      const moneyRuns = line.items.filter(item => item.x >= 390 && item.x < 570).map(item => ({ x: item.x, amount: item.text.match(/(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}/)?.[0] })).filter(item => item.amount);
      const debitRun = moneyRuns.find(item => item.x >= 390 && item.x < 462);
      const creditRun = moneyRuns.find(item => item.x >= 462 && item.x < 525);
      const balanceRun = moneyRuns.filter(item => item.x >= 525).at(-1);
      const debit = debitRun ? amountPaise(debitRun.amount!) : undefined;
      const credit = creditRun ? amountPaise(creditRun.amount!) : undefined;
      const balance = balanceRun ? amountPaise(balanceRun.amount!) : undefined;
      const amount = debit ?? credit;
      if (!amount || balance === undefined) continue;
      const serial = lineRun(line, item => item.x < 55 && /^\d+$/.test(item.text.trim()));
      if (serial) serialNumbers.push(Number(serial));
      const description = cleanDescription(line.items.filter(item => item.x >= 100 && item.x < 390).map(item => item.text).join(" ")) || "ICICI transaction";
      const direction = debit ? "debit" : "credit";
      const suggestion: TransactionKind = direction === "credit" ? "income" : /\bSIP\b|\bIPO\b/i.test(description) ? "investment" : /credit\s*card/i.test(description) ? "card_payment" : "expense";
      rows.push({ id: rowId("icici", rows.length, date, amount), date, description, amountPaise: amount, direction, accountKey: "icici-bank", accountLabel: "ICICI Bank", accountKind: "bank", suggestion, balancePaise: balance });
    } else if (rows.length && line.items.some(item => item.x >= 100 && item.x < 390) && !/www\.|dial your bank|never share|sincerely|legends for|transaction\s+date|withdrawal|deposit|balance/i.test(line.text)) {
      const continuation = line.items.filter(item => item.x >= 100 && item.x < 390).map(item => item.text).join(" ");
      const previous = rows.at(-1)!;
      previous.description = cleanDescription(`${previous.description} ${continuation}`);
    }
    }
  }
  if (!rows.length) throw new Error("No ICICI transactions found. The PDF may be scanned or use a different statement layout.");
  const debits = rows.filter(row => row.direction === "debit").reduce((sum, row) => sum + row.amountPaise, 0);
  const credits = rows.filter(row => row.direction === "credit").reduce((sum, row) => sum + row.amountPaise, 0);
  const first = rows[0]; const last = rows.at(-1)!;
  const firstMovement = (first.direction === "credit" ? first.amountPaise : -first.amountPaise);
  const opening = first.balancePaise! - firstMovement;
  const checks: StatementCheck[] = [
    addCheck("Closing balance from activity", last.balancePaise!, opening + credits - debits),
  ];
  let running = opening; let balanceMismatches = 0;
  for (const row of rows) {
    running += row.direction === "credit" ? row.amountPaise : -row.amountPaise;
    if (running !== row.balancePaise) balanceMismatches++;
  }
  checks.push({ label: "Running balance rows", expected: "0 mismatches", actual: `${balanceMismatches} mismatches`, passed: balanceMismatches === 0, detail: `${rows.length} transaction balances checked` });
  const sequenceValid = serialNumbers.length === rows.length && serialNumbers.every((serial, index) => serial === index + 1);
  checks.push({ label: "Transaction row sequence", expected: `${rows.length} consecutive rows`, actual: sequenceValid ? `${serialNumbers.length} consecutive rows` : `${serialNumbers.length} serials for ${rows.length} parsed rows`, passed: sequenceValid });
  const periodMatch = text.match(/period\s+([A-Za-z]+\s+\d{1,2},\s*\d{4})\s*-\s*([A-Za-z]+\s+\d{1,2},\s*\d{4})/i);
  const parseUsDate = (v?: string) => { if (!v) return undefined; const d = new Date(`${v} UTC`); return Number.isNaN(d.valueOf()) ? undefined : d.toISOString().slice(0, 10); };
  return { format: "icici-bank", issuer: "ICICI Bank", periodStart: parseUsDate(periodMatch?.[1]), periodEnd: parseUsDate(periodMatch?.[2]), rows,
    sources: [{ key: "icici-bank", label: "ICICI Bank", kind: "bank" }], checks,
    totals: { debitsPaise: debits, creditsPaise: credits, openingBalancePaise: opening, closingBalancePaise: last.balancePaise } };
}

function firstMoneyAfter(lines: PdfLine[], pattern: RegExp) {
  const index = lines.findIndex(line => pattern.test(line.text));
  if (index < 0) return undefined;
  for (const line of lines.slice(index, index + 4)) {
    const value = currencyValues(line.text)[0];
    if (value !== undefined) return value;
  }
  return undefined;
}
function parseSbiCard(pages: PdfLine[][], text: string): ParsedStatement {
  const rows: StatementRow[] = [];
  for (const page of pages) {
    const pageText = page.map(line => line.text).join("\n");
    if (!/for\s+Statement\s+Period/i.test(pageText)) continue;
    let lastDate: string | undefined;
    let index = 0;
    for (const line of page) {
      const dateText = lineRun(line, item => item.x < 70 && /^\d{2}\s+[A-Za-z]{3}\s+\d{2}$/.test(item.text.trim()));
      const date = dateText ? parseLongDate(dateText) : undefined;
      const amountItem = line.items.filter(item => item.x >= 330 && item.x < 415).map(item => item.text.match(/(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}/)?.[0]).find(Boolean);
      const sideText = line.items.filter(item => item.x >= 405 && item.x < 445).map(item => item.text.trim()).join(" ");
      if (!amountItem || !/\b[CD]\b/.test(sideText)) continue;
      const amount = amountPaise(amountItem);
      if (!amount || amount <= 0) continue;
      const description = cleanDescription(line.items.filter(item => item.x >= 65 && item.x < 355).map(item => item.text).join(" ")) || "SBI Card transaction";
      const effectiveDate = date ?? lastDate;
      if (!effectiveDate) continue;
      lastDate = effectiveDate;
      const direction = sideText.includes("C") ? "credit" : "debit";
      const suggestion: TransactionKind = direction === "debit" ? "card_purchase" : /payment\s*received/i.test(description) ? "card_payment" : "refund";
      rows.push({ id: rowId("sbi-card", index++, effectiveDate, amount), date: effectiveDate, description, amountPaise: amount, direction, accountKey: "sbi-card", accountLabel: "SBI Credit Card", accountKind: "credit_card", suggestion });
    }
  }
  if (!rows.length) throw new Error("No SBI Card transactions found. The statement may be scanned or use an unsupported layout.");
  const debits = rows.filter(row => row.direction === "debit").reduce((sum, row) => sum + row.amountPaise, 0);
  const credits = rows.filter(row => row.direction === "credit").reduce((sum, row) => sum + row.amountPaise, 0);
  const firstPage = pages[0];
  const previousFromLabel = firstMoneyAfter(firstPage, /Previous Balance\s*\(\s*`?\s*\)/i);
  const due = firstMoneyAfter(firstPage, /Total Amount Due/i);
  const minimum = firstMoneyAfter(firstPage, /Minimum Amount Due/i);
  const summaryValues = firstPage.map(line => currencyValues(line.text)).find(values => values.length >= 5);
  const previous = previousFromLabel ?? summaryValues?.[0];
  const payments = summaryValues?.[1]; const purchases = summaryValues?.[2]; const fees = summaryValues?.[3]; const outstanding = summaryValues?.[4];
  const periodMatch = text.match(/Statement\s+Period\s*:\s*(\d{2}\s+[A-Za-z]{3}\s+\d{2})\s+to\s+(\d{2}\s+[A-Za-z]{3}\s+\d{2})/i);
  const dueDateMatch = text.match(/Payment Due Date\s+([0-3]\d\s+[A-Za-z]{3}\s+\d{4})/i);
  const calculated = (previous ?? 0) + debits - credits;
  const checks: StatementCheck[] = [];
  if (previous !== undefined && outstanding !== undefined) checks.push(addCheck("Card closing balance from activity", outstanding, calculated,
    Math.abs(calculated - outstanding) <= 50 ? "Any difference within 50 paise reflects whole-rupee rounding shown by the issuer; the source row amounts are retained unchanged." : "Statement rows include the statement's prior balance, payments, purchases and fees.", 50));
  if (purchases !== undefined) checks.push(addCheck("Purchase and fee rows", purchases + (fees ?? 0), debits));
  if (payments !== undefined) checks.push(addCheck("Card payment rows", payments, credits));
  return { format: "sbi-card", issuer: "SBI Card", periodStart: parseLongDate(periodMatch?.[1] ?? ""), periodEnd: parseLongDate(periodMatch?.[2] ?? ""), rows,
    sources: [{ key: "sbi-card", label: "SBI Credit Card", kind: "credit_card" }], checks,
    totals: { debitsPaise: debits, creditsPaise: credits, cardPreviousBalancePaise: previous, cardPaymentsPaise: credits, cardPurchasesPaise: purchases, cardFeesPaise: fees, closingBalancePaise: outstanding, statementDuePaise: due, minimumDuePaise: minimum, paymentDueDate: dueDateMatch ? parseLongDate(dueDateMatch[1]) : undefined } };
}
