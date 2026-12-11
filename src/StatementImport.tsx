import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, FileUp, LoaderCircle, RotateCcw, ShieldCheck } from "lucide-react";
import { db } from "./db";
import { postTransactions } from "./lib/ledger";
import { formatINR } from "./lib/money";
import { readFinanceStatement } from "./lib/pdfStatements";
import { matchStatementRow } from "./lib/reconciliation";
import { buildStatementPostEntries, categoryKindForStatementPosting, statementPostingKinds } from "./lib/statementPosting";
import type { ParsedStatement } from "./lib/statements";
import type { Category, FinanceTransaction, FinancialAccount, StagedStatementRow, StatementImportRecord } from "./types";

type SavedReview = { record: StatementImportRecord; rows: StagedStatementRow[] };
type CurrentReview = { id?: string; filename: string; fileHash: string; parsed: ParsedStatement; rows: StagedStatementRow[] };
function includeExactPaymentPartners(rows: StagedStatementRow[], matches: Map<string, ReturnType<typeof matchStatementRow>>, savedReviews: SavedReview[]) {
  const result = new Map(rows.map(row => [row.id, row]));
  for (const row of rows) {
    const match = matches.get(row.id);
    if (match?.state !== "Matched" || match.transaction || !match.relatedRow || match.relatedRow.suggestion !== "card_payment") continue;
    const partner = savedReviews.flatMap(review => review.rows).find(candidate => candidate.id === match.relatedRow?.id);
    if (partner?.status === "staged") result.set(partner.id, { ...partner, postingKind: "card_payment", approvedForPosting: true });
  }
  return [...result.values()];
}
function defaultAccount(sourceKey: string) {
  return ({ "icici-bank": "bank-a", "paytm-sbi-bank": "bank-b", "paytm-rupay": "card-a", "sbi-card": "card-b" } as Record<string, string>)[sourceKey] ?? "";
}

export default function StatementImport({ onPosted }: { onPosted: () => Promise<void> }) {
  const [accounts, setAccounts] = useState<FinancialAccount[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [transactions, setTransactions] = useState<FinanceTransaction[]>([]);
  const [savedReviews, setSavedReviews] = useState<SavedReview[]>([]);
  const [current, setCurrent] = useState<CurrentReview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showAllRows, setShowAllRows] = useState(false);

  async function loadSaved() {
    const statementCategories: Category[] = [
      { id: "statement-other-expense", name: "Uncategorized statement expense", kind: "expense", color: "#8b95a5" },
      { id: "statement-other-income", name: "Uncategorized statement income", kind: "income", color: "#8b95a5" },
      { id: "statement-other-investment", name: "Uncategorized statement investment", kind: "investment", color: "#8b95a5" }
    ];
    const existingDefaults = await db.categories.bulkGet(statementCategories.map(category => category.id));
    const missingDefaults = statementCategories.filter((_, index) => !existingDefaults[index]);
    if (missingDefaults.length) await db.categories.bulkAdd(missingDefaults);
    const [nextAccounts, nextTransactions, records] = await Promise.all([
      db.accounts.toArray(), db.transactions.toArray(), db.statementImports.orderBy("importedAt").reverse().toArray()
    ]);
    setCategories(await db.categories.toArray());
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
    return savedReviews.flatMap(review => review.rows).filter(row => row.importId !== currentImportId && row.status !== "ignored" && row.status !== "posted");
  }, [savedReviews, current?.rows]);
  const matches = useMemo(() => new Map((current?.rows ?? []).map(row => [row.id, matchStatementRow(row, accounts.find(account => account.id === row.mappedAccountId), transactions, otherStatementRows)])), [current?.rows, accounts, transactions, otherStatementRows]);
  const matchedCount = [...matches.values()].filter(match => match.state === "Matched").length;
  const possibleCount = [...matches.values()].filter(match => match.state === "Possible match").length;
  const newCount = (current?.rows.length ?? 0) - matchedCount - possibleCount;
  const selectedRows = current?.rows.filter(row => row.approvedForPosting && row.status === "staged" && !matches.get(row.id)?.transaction) ?? [];
  const rowsForPosting = includeExactPaymentPartners(selectedRows, matches, savedReviews);
  const postReadiness = useMemo(() => {
    if (!current?.id) return { ready: false, error: "Save this review locally before posting rows." };
    const failedChecks = current.parsed.checks.filter(check => !check.passed);
    if (failedChecks.length) return { ready: false, error: `Fix the statement tally first: ${failedChecks.map(check => check.label).join(", ")}.` };
    if (!selectedRows.length) return { ready: false, error: "Select at least one new row. Possible matches are never selected automatically." };
    try { buildStatementPostEntries(rowsForPosting, accounts, categories); return { ready: true, error: "" }; }
    catch (cause) { return { ready: false, error: cause instanceof Error ? cause.message : "Review the selected rows before posting." }; }
  }, [current?.id, selectedRows, rowsForPosting, accounts, categories]);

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
      const rows: StagedStatementRow[] = parsed.rows.map(row => {
        const postingKind = row.suggestion === "opening_balance" ? "expense" : row.suggestion;
        const categoryKind = categoryKindForStatementPosting(postingKind);
        const category = categories.find(item => item.id === `statement-other-${categoryKind}`) ?? categories.find(item => item.kind === categoryKind);
        return { ...row, id: `${id}:${row.id}`, statementRowId: row.id, importId: id, mappedAccountId: defaultAccount(row.accountKey), status: "staged",
          postingKind, postingCategoryId: category?.id, approvedForPosting: false };
      });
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

  async function updateRow(rowId: string, patch: Partial<StagedStatementRow>) {
    if (!current) return;
    const rows = current.rows.map(row => row.id === rowId ? { ...row, ...patch } : row);
    setCurrent({ ...current, rows });
    if (current.id) {
      try {
        await db.statementRows.bulkPut(rows);
        setSavedReviews(existing => existing.map(review => review.record.id === current.id ? { ...review, rows } : review));
      } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save the statement review choices."); }
    }
  }

  function selectNewRows(select: boolean) {
    if (!current) return;
    const rows = current.rows.map(row => ({ ...row, approvedForPosting: select && row.status === "staged" && matches.get(row.id)?.state === "New" }));
    setCurrent({ ...current, rows });
    if (current.id) {
      void db.statementRows.bulkPut(rows).then(() => setSavedReviews(existing => existing.map(review => review.record.id === current.id ? { ...review, rows } : review)))
        .catch(cause => setError(cause instanceof Error ? cause.message : "Could not save the statement review choices."));
    }
  }

  async function postSelectedRows() {
    if (!current?.id) return;
    const rowsToPost = current.rows.filter(row => row.approvedForPosting && row.status === "staged" && !matches.get(row.id)?.transaction);
    setBusy(true); setError(""); setNotice("");
    try {
      const entries = buildStatementPostEntries(includeExactPaymentPartners(rowsToPost, matches, savedReviews), accounts, categories);
      const transactionByRow = new Map(entries.flatMap(entry => entry.rowIds.map(rowId => [rowId, entry.transaction.id] as const)));
      const updatedRows = current.rows.map(row => transactionByRow.has(row.id)
        ? { ...row, status: "posted" as const, matchedTransactionId: transactionByRow.get(row.id), approvedForPosting: false }
        : row);
      const updatedPartners = savedReviews.flatMap(review => review.rows).filter(row => transactionByRow.has(row.id)).map(row => ({ ...row, status: "posted" as const, matchedTransactionId: transactionByRow.get(row.id), approvedForPosting: false }));
      await postTransactions(entries.map(({ transaction, postings }) => ({ transaction, postings })), [...updatedRows.filter(row => row.status === "posted"), ...updatedPartners]);
      await loadSaved();
      setCurrent({ ...current, rows: updatedRows });
      await onPosted();
      setNotice(`${transactionByRow.size} statement row${transactionByRow.size === 1 ? "" : "s"} posted to the ledger. Dashboard balances now include the confirmed entries.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not post the selected statement rows. No entries were added.");
    } finally { setBusy(false); }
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
        {current.parsed.sources.map(source => <label className="mapping-row" key={source.key}><span>{source.label}<small>{source.kind === "bank" ? "Bank account" : "Credit card"}</small></span><select disabled={current.rows.some(row => row.accountKey === source.key && row.status === "posted")} value={mappings.get(source.key) ?? ""} onChange={event => void updateMapping(source.key, event.target.value)}><option value="">Choose account</option>{accounts.filter(account => account.kind === source.kind).map(account => <option key={account.id} value={account.id}>{account.institution} · {account.name}</option>)}</select></label>)}
      </div>
      <div className="statement-card"><div className="statement-card-heading"><div><strong>Statement checks</strong><span>Totals are recalculated from parsed statement rows.</span></div></div>
        <div className="statement-checks">{current.parsed.checks.map((check, index) => <div className="check-row" key={`${check.label}-${index}`}><span className={`check-icon ${check.passed ? "pass" : "fail"}`}>{check.passed ? <Check size={14}/> : <AlertTriangle size={14}/>}</span><div><strong>{check.label}</strong><small>{check.detail ?? `${check.expected} · parsed ${check.actual}`}</small></div><b>{check.passed ? "Tally" : "Review"}{check.differencePaise ? ` · ${formatINR(Math.abs(check.differencePaise))}` : ""}</b></div>)}</div>
        <div className="statement-totals"><span>Debits <b>{formatINR(current.parsed.totals.debitsPaise)}</b></span><span>Credits <b>{formatINR(current.parsed.totals.creditsPaise)}</b></span>{current.parsed.totals.openingBalancePaise !== undefined && <span>Opening balance <b>{formatINR(current.parsed.totals.openingBalancePaise)}</b></span>}{current.parsed.totals.closingBalancePaise !== undefined && <span>Statement balance <b>{formatINR(current.parsed.totals.closingBalancePaise)}</b></span>}{current.parsed.totals.minimumDuePaise !== undefined && <span>Minimum due <b>{formatINR(current.parsed.totals.minimumDuePaise)}</b></span>}{current.parsed.totals.paymentDueDate && <span>Payment due date <b>{current.parsed.totals.paymentDueDate}</b></span>}</div>
      </div>
      <div className="statement-card"><div className="statement-card-heading"><div><strong>Transaction reconciliation</strong><span>Exact matches stay out of the posting batch. Possible matches need an explicit row selection.</span></div></div>
        {current.id ? <div className="statement-post-actions"><div><button className="text-button" disabled={busy} onClick={() => selectNewRows(true)}>Select new rows</button><button className="text-button" disabled={busy} onClick={() => selectNewRows(false)}>Clear selection</button></div><button className="primary-button" disabled={busy || !postReadiness.ready} onClick={() => void postSelectedRows()}><Check size={16}/>{busy ? "Posting…" : `Post selected rows (${selectedRows.length})`}</button><small>{postReadiness.ready ? "Posting is atomic: either every selected entry and row status is saved, or none are." : postReadiness.error}</small></div> : <div className="statement-post-actions"><small>Save this review locally before choosing rows to post. Unmatched rows remain staged until you select and confirm them.</small></div>}
        <div className="table-card statement-table"><div className="table-scroll"><table><thead><tr><th>DATE</th><th>DESCRIPTION</th><th>ACCOUNT</th><th className="align-right">AMOUNT</th><th>REVIEW</th><th>POST / CLASSIFY</th></tr></thead><tbody>{visibleRows.map(row => { const match = matches.get(row.id)!; const account = accounts.find(item => item.id === row.mappedAccountId); const kind = row.postingKind ?? (row.suggestion === "opening_balance" ? "expense" : row.suggestion); const categoryKind = categoryKindForStatementPosting(kind); const relatedKind = kind === "transfer" ? "bank" : kind === "card_payment" ? account?.kind === "bank" ? "credit_card" : "bank" : undefined; const eligible = current.id && row.status === "staged" && !match.transaction; const rowCategories = categoryKind ? categories.filter(category => category.kind === categoryKind) : []; const matchLabel = row.status === "posted" ? "Posted" : match.transaction ? "Already in ledger" : match.relatedRow ? "Statement pair" : match.state; return <tr key={row.id}><td>{new Date(`${row.date}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</td><td><strong>{row.description}</strong></td><td>{account ? `${account.institution} · ${account.name}` : "Choose account"}</td><td className={`align-right amount ${row.direction === "credit" ? "positive" : ""}`}>{row.direction === "credit" ? "+" : "−"}{formatINR(row.amountPaise)}</td><td><span className={`match-pill ${match.state.toLowerCase().replace(" ", "-")}`}>{matchLabel}</span>{match.difference ? <small className="match-detail">Δ {formatINR(match.difference)}</small> : null}</td><td className="statement-post-cell">{current.id && row.status !== "posted" && row.status !== "ignored" ? <><label className="post-row-choice"><input type="checkbox" aria-label={`Post ${row.description}`} disabled={!eligible || busy} checked={Boolean(row.approvedForPosting)} onChange={event => void updateRow(row.id, { approvedForPosting: event.target.checked })}/><span>{match.transaction ? "Already in ledger" : match.relatedRow ? "Post matched pair" : "Post as new"}</span></label><select aria-label={`Classification for ${row.description}`} disabled={!eligible || busy} value={kind} onChange={event => { const nextKind = event.target.value as Exclude<FinanceTransaction["kind"], "opening_balance">; const nextCategoryKind = categoryKindForStatementPosting(nextKind); const nextCategory = categories.find(category => category.id === `statement-other-${nextCategoryKind}`) ?? categories.find(category => category.kind === nextCategoryKind); void updateRow(row.id, { postingKind: nextKind, postingCategoryId: nextCategory?.id, relatedAccountId: undefined }); }}>{statementPostingKinds(row).map(option => <option key={option} value={option}>{option.replaceAll("_", " ")}</option>)}</select>{categoryKind && <select aria-label={`Category for ${row.description}`} disabled={!eligible || busy} value={row.postingCategoryId ?? ""} onChange={event => void updateRow(row.id, { postingCategoryId: event.target.value || undefined })}><option value="">Choose category</option>{rowCategories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select>}{relatedKind && <select aria-label={`Related account for ${row.description}`} disabled={!eligible || busy} value={row.relatedAccountId ?? ""} onChange={event => void updateRow(row.id, { relatedAccountId: event.target.value || undefined })}><option value="">Choose {relatedKind === "bank" ? "bank" : "card"}</option>{accounts.filter(item => item.kind === relatedKind).map(item => <option key={item.id} value={item.id}>{item.institution} · {item.name}</option>)}</select>}</> : row.status === "posted" ? <span>Posted to ledger</span> : row.status === "ignored" ? <span>Ignored</span> : <span>Already in ledger</span>}</td></tr>; })}</tbody></table></div></div>
        {current.rows.length > 30 && <button className="text-button" onClick={() => setShowAllRows(!showAllRows)}>{showAllRows ? "Show first 30 rows" : `Show all ${current.rows.length} rows`}</button>}
      </div>
    </>}
    {savedReviews.length > 0 && <div className="statement-card recent-statements"><div className="statement-card-heading"><div><strong>Saved statement reviews</strong><span>Private to this browser profile.</span></div><button className="text-button" onClick={() => { setCurrent(undefined); setNotice(""); setError(""); }}><RotateCcw size={14}/> New review</button></div>{savedReviews.map(review => <button className="saved-review-row" key={review.record.id} onClick={() => void openSaved(review)}><span><strong>{review.record.filename}</strong><small>{review.record.issuer} · {review.record.rowCount} rows · {new Date(review.record.importedAt).toLocaleDateString("en-IN")}</small></span><b>{review.record.periodStart ?? ""}{review.record.periodEnd ? ` – ${review.record.periodEnd}` : ""}</b></button>)}</div>}
  </section>;
}

function StatementMetric({ label, value, detail, tone }: { label: string; value: string; detail: string; tone: string }) {
  return <div className={`statement-metric ${tone}`}><span>{label}</span><strong>{value}</strong><small>{detail}</small></div>;
}
