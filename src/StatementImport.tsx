import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, FileUp, LoaderCircle, RotateCcw, ShieldCheck } from "lucide-react";
import { db } from "./db";
import { formatINR } from "./lib/money";
import { readFinanceStatement } from "./lib/pdfStatements";
import { matchStatementRow } from "./lib/reconciliation";
import type { ParsedStatement } from "./lib/statements";
import type { FinanceTransaction, FinancialAccount, StagedStatementRow, StatementImportRecord } from "./types";

type SavedReview = { record: StatementImportRecord; rows: StagedStatementRow[] };
type CurrentReview = { id?: string; filename: string; fileHash: string; parsed: ParsedStatement; rows: StagedStatementRow[] };
function defaultAccount(sourceKey: string) {
  return ({ "icici-bank": "bank-a", "paytm-sbi-bank": "bank-b", "paytm-rupay": "card-a", "sbi-card": "card-b" } as Record<string, string>)[sourceKey] ?? "";
}

export default function StatementImport() {
  const [accounts, setAccounts] = useState<FinancialAccount[]>([]);
  const [transactions, setTransactions] = useState<FinanceTransaction[]>([]);
  const [savedReviews, setSavedReviews] = useState<SavedReview[]>([]);
  const [current, setCurrent] = useState<CurrentReview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showAllRows, setShowAllRows] = useState(false);

  async function loadSaved() {
    const [nextAccounts, nextTransactions, records] = await Promise.all([
      db.accounts.toArray(), db.transactions.toArray(), db.statementImports.orderBy("importedAt").reverse().toArray()
    ]);
    setAccounts(nextAccounts); setTransactions(nextTransactions);
    const reviews = await Promise.all(records.map(async record => ({ record, rows: await db.statementRows.where("importId").equals(record.id).toArray() })));
    setSavedReviews(reviews);
  }
  useEffect(() => { void loadSaved(); }, []);

  const mappings = useMemo(() => {
    const values = new Map<string, string>();
    for (const row of current?.rows ?? []) if (!values.has(row.accountKey)) values.set(row.accountKey, row.mappedAccountId);
    return values;
  }, [current?.rows]);
  const otherStatementRows = useMemo(() => {
    const currentImportId = current?.rows[0]?.importId;
    return savedReviews.flatMap(review => review.rows).filter(row => row.importId !== currentImportId);
  }, [savedReviews, current?.rows]);
  const matches = useMemo(() => new Map((current?.rows ?? []).map(row => [row.id, matchStatementRow(row, accounts.find(account => account.id === row.mappedAccountId), transactions, otherStatementRows)])), [current?.rows, accounts, transactions, otherStatementRows]);
  const matchedCount = [...matches.values()].filter(match => match.state === "Matched").length;
  const possibleCount = [...matches.values()].filter(match => match.state === "Possible match").length;
  const newCount = (current?.rows.length ?? 0) - matchedCount - possibleCount;

  async function openSaved(review: SavedReview) {
    const { record, rows } = review;
    const sources = [...new Map(rows.map(row => [row.accountKey, { key: row.accountKey, label: row.accountLabel, kind: row.accountKind }])).values()];
    const parsed: ParsedStatement = { format: record.format, issuer: record.issuer, periodStart: record.periodStart, periodEnd: record.periodEnd,
      rows: rows.map(({ importId: _importId, statementRowId: _statementRowId, mappedAccountId: _mappedAccountId, status: _status, matchedTransactionId: _matched, ...row }) => row),
      sources, checks: record.checks, totals: record.totals };
    setCurrent({ id: record.id, filename: record.filename, fileHash: record.fileHash, parsed, rows }); setError(""); setNotice("");
  }

  async function onFile(file?: File) {
    if (!file) return;
    setBusy(true); setError(""); setNotice(""); setCurrent(undefined);
    try {
      const parsed = await readFinanceStatement(file);
      const hashBytes = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      const fileHash = [...new Uint8Array(hashBytes)].map(byte => byte.toString(16).padStart(2, "0")).join("");
      const existing = await db.statementImports.where("fileHash").equals(fileHash).first();
      if (existing) {
        const saved = savedReviews.find(review => review.record.id === existing.id) ?? { record: existing, rows: await db.statementRows.where("importId").equals(existing.id).toArray() };
        await openSaved(saved); setNotice("This exact PDF was already staged. Its saved review is open; no rows were added again."); return;
      }
      const id = crypto.randomUUID();
      const rows: StagedStatementRow[] = parsed.rows.map(row => ({ ...row, id: `${id}:${row.id}`, statementRowId: row.id, importId: id, mappedAccountId: defaultAccount(row.accountKey), status: "staged" }));
      setCurrent({ filename: file.name, fileHash, parsed, rows });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not read this PDF.");
    } finally { setBusy(false); }
  }

  async function saveReview() {
    if (!current || current.id) return;
    const hasUnmappedSource = current.rows.some(row => {
      const account = accounts.find(item => item.id === row.mappedAccountId);
      return !account || account.kind !== row.accountKind;
    });
    if (hasUnmappedSource) { setError("Map each statement source to a matching bank or card account before saving the review."); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      const id = current.rows[0]?.importId ?? crypto.randomUUID();
      const record: StatementImportRecord = { id, fileHash: current.fileHash, filename: current.filename,
        format: current.parsed.format, issuer: current.parsed.issuer, periodStart: current.parsed.periodStart, periodEnd: current.parsed.periodEnd,
        importedAt: new Date().toISOString(), rowCount: current.rows.length, totals: current.parsed.totals, checks: current.parsed.checks };
      const existing = await db.statementImports.where("fileHash").equals(current.fileHash).first();
      if (existing) throw new Error("This PDF has already been staged. Open it from recent statement reviews.");
      await db.transaction("rw", db.statementImports, db.statementRows, async () => {
        await db.statementImports.add(record);
        await db.statementRows.bulkAdd(current.rows);
      });
      setCurrent({ ...current, id }); setNotice("Statement rows saved in this browser for later review. No ledger entries were posted.");
      await loadSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this statement review.");
    } finally { setBusy(false); }
  }

  async function updateMapping(accountKey: string, accountId: string) {
    if (!current) return;
    const rows = current.rows.map(row => row.accountKey === accountKey ? { ...row, mappedAccountId: accountId } : row);
    setCurrent({ ...current, rows });
    if (current.id) {
      await db.statementRows.bulkPut(rows);
      setSavedReviews(existing => existing.map(review => review.record.id === current.id ? { ...review, rows } : review));
    }
  }

  const visibleRows = current?.rows.slice(0, showAllRows ? undefined : 30) ?? [];
  return <section className="page statement-page">
    <div className="page-heading"><div><p className="eyebrow">LOCAL PDF IMPORT</p><h1>Statements</h1><p className="subheading">Read, tally and compare statement rows with your local ledger.</p></div></div>
    <div className="statement-privacy"><ShieldCheck size={19}/><div><strong>PDFs stay in this browser</strong><span>Text is extracted locally. Only your staged rows and statement totals are saved in IndexedDB; the original PDF is not stored or uploaded.</span></div></div>
    <label className={`statement-upload ${busy ? "is-busy" : ""}`}>
      <input type="file" accept="application/pdf,.pdf" disabled={busy} onChange={event => { void onFile(event.target.files?.[0]); event.currentTarget.value = ""; }}/>
      {busy ? <LoaderCircle className="spin" size={25}/> : <FileUp size={25}/>}
      <strong>{busy ? "Reading and checking statement…" : "Choose a PDF statement"}</strong>
      <span>Supported: Paytm UPI, ICICI Bank transaction statements and SBI Card statements · up to 30 MB</span>
    </label>
    {error && <div className="statement-alert error"><AlertTriangle size={18}/>{error}</div>}
    {notice && <div className="statement-alert success"><Check size={18}/>{notice}</div>}
    {current && <>
      <div className="statement-title-row"><div><p className="eyebrow">{current.parsed.issuer}{current.parsed.periodStart && current.parsed.periodEnd ? ` · ${current.parsed.periodStart} to ${current.parsed.periodEnd}` : ""}</p><h2>{current.filename}</h2><p>{current.rows.length} transactions found · {current.id ? "Saved locally" : "Not saved yet"}</p></div>{!current.id && <button className="primary-button" disabled={busy} onClick={() => void saveReview()}><Check size={16}/> Save review locally</button>}</div>
      <div className="statement-metrics">
        <StatementMetric label="Matched" value={String(matchedCount)} detail="Exact ledger or cross-statement match" tone="green"/>
        <StatementMetric label="Possible match" value={String(possibleCount)} detail="Within one day / ₹1" tone="orange"/>
        <StatementMetric label="New rows" value={String(newCount)} detail="No ledger match found" tone="blue"/>
      </div>
      <div className="statement-card"><div className="statement-card-heading"><div><strong>Account mapping</strong><span>Review the source account assigned to each set of transactions.</span></div></div>
        {current.parsed.sources.map(source => <label className="mapping-row" key={source.key}><span>{source.label}<small>{source.kind === "bank" ? "Bank account" : "Credit card"}</small></span><select value={mappings.get(source.key) ?? ""} onChange={event => void updateMapping(source.key, event.target.value)}><option value="">Choose account</option>{accounts.filter(account => account.kind === source.kind).map(account => <option key={account.id} value={account.id}>{account.institution} · {account.name}</option>)}</select></label>)}
      </div>
      <div className="statement-card"><div className="statement-card-heading"><div><strong>Statement checks</strong><span>Totals are recalculated from parsed statement rows.</span></div></div>
        <div className="statement-checks">{current.parsed.checks.map((check, index) => <div className="check-row" key={`${check.label}-${index}`}><span className={`check-icon ${check.passed ? "pass" : "fail"}`}>{check.passed ? <Check size={14}/> : <AlertTriangle size={14}/>}</span><div><strong>{check.label}</strong><small>{check.detail ?? `${check.expected} · parsed ${check.actual}`}</small></div><b>{check.passed ? "Tally" : "Review"}{check.differencePaise ? ` · ${formatINR(Math.abs(check.differencePaise))}` : ""}</b></div>)}</div>
        <div className="statement-totals"><span>Debits <b>{formatINR(current.parsed.totals.debitsPaise)}</b></span><span>Credits <b>{formatINR(current.parsed.totals.creditsPaise)}</b></span>{current.parsed.totals.openingBalancePaise !== undefined && <span>Opening balance <b>{formatINR(current.parsed.totals.openingBalancePaise)}</b></span>}{current.parsed.totals.closingBalancePaise !== undefined && <span>Statement balance <b>{formatINR(current.parsed.totals.closingBalancePaise)}</b></span>}{current.parsed.totals.minimumDuePaise !== undefined && <span>Minimum due <b>{formatINR(current.parsed.totals.minimumDuePaise)}</b></span>}{current.parsed.totals.paymentDueDate && <span>Payment due date <b>{current.parsed.totals.paymentDueDate}</b></span>}</div>
      </div>
      <div className="statement-card"><div className="statement-card-heading"><div><strong>Transaction reconciliation</strong><span>Matches are suggestions only; no statement row has been posted to the ledger.</span></div></div>
        <div className="table-card statement-table"><div className="table-scroll"><table><thead><tr><th>DATE</th><th>DESCRIPTION</th><th>ACCOUNT</th><th className="align-right">AMOUNT</th><th>REVIEW</th></tr></thead><tbody>{visibleRows.map(row => { const match = matches.get(row.id)!; const account = accounts.find(item => item.id === row.mappedAccountId); return <tr key={row.id}><td>{new Date(`${row.date}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</td><td><strong>{row.description}</strong></td><td>{account ? `${account.institution} · ${account.name}` : "Choose account"}</td><td className={`align-right amount ${row.direction === "credit" ? "positive" : ""}`}>{row.direction === "credit" ? "+" : "−"}{formatINR(row.amountPaise)}</td><td><span className={`match-pill ${match.state.toLowerCase().replace(" ", "-")}`}>{match.state}</span>{match.difference ? <small className="match-detail">Δ {formatINR(match.difference)}</small> : null}</td></tr>; })}</tbody></table></div></div>
        {current.rows.length > 30 && <button className="text-button" onClick={() => setShowAllRows(!showAllRows)}>{showAllRows ? "Show first 30 rows" : `Show all ${current.rows.length} rows`}</button>}
      </div>
    </>}
    {savedReviews.length > 0 && <div className="statement-card recent-statements"><div className="statement-card-heading"><div><strong>Saved statement reviews</strong><span>Private to this browser profile.</span></div><button className="text-button" onClick={() => { setCurrent(undefined); setNotice(""); setError(""); }}><RotateCcw size={14}/> New review</button></div>{savedReviews.map(review => <button className="saved-review-row" key={review.record.id} onClick={() => void openSaved(review)}><span><strong>{review.record.filename}</strong><small>{review.record.issuer} · {review.record.rowCount} rows · {new Date(review.record.importedAt).toLocaleDateString("en-IN")}</small></span><b>{review.record.periodStart ?? ""}{review.record.periodEnd ? ` – ${review.record.periodEnd}` : ""}</b></button>)}</div>}
  </section>;
}

function StatementMetric({ label, value, detail, tone }: { label: string; value: string; detail: string; tone: string }) {
  return <div className={`statement-metric ${tone}`}><span>{label}</span><strong>{value}</strong><small>{detail}</small></div>;
}
