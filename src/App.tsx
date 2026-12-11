import { useEffect, useMemo, useState } from "react";
import { Activity, ArrowDownLeft, ArrowLeftRight, ArrowUpRight, CreditCard, FileUp, LayoutDashboard, Moon, Plus, ReceiptText, Settings, Sun, Wallet, X } from "lucide-react";
import { db, seedDemoData } from "./db";
import { calculateAllBalances, makePosting, postTransaction } from "./lib/ledger";
import { formatINR, rupeesToPaise } from "./lib/money";
import { summarizeMonth, transactionsForMonth } from "./lib/reports";
import { clearAllFinanceActivity } from "./lib/clearData";
import type { FinanceTransaction, FinancialAccount } from "./types";
import StatementImport from "./StatementImport";

type Page = "Overview" | "Transactions" | "Statements" | "Accounts & cards" | "Reports" | "Settings";
type BalanceRow = Awaited<ReturnType<typeof calculateAllBalances>>[number];

export default function App() {
  const [page, setPage] = useState<Page>("Overview");
  const [theme, setTheme] = useState<"light" | "dark">(() => (localStorage.getItem("fh-theme") as "light"|"dark") || "light");
  const [balances, setBalances] = useState<BalanceRow[]>([]);
  const [transactions, setTransactions] = useState<FinanceTransaction[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [showAccountEditor, setShowAccountEditor] = useState(false);
  const [selectedMonth, setSelectedMonth] = useState(() => localDate().slice(0, 7));
  const [ready, setReady] = useState(false);
  const [clearConfirm, setClearConfirm] = useState(false);
  const [clearPhrase, setClearPhrase] = useState("");
  const [clearError, setClearError] = useState("");

  async function refresh() {
    setBalances(await calculateAllBalances());
    setTransactions(await db.transactions.orderBy("date").reverse().toArray());
  }
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("fh-theme", theme);
  }, [theme]);
  useEffect(() => {
    seedDemoData().then(refresh).then(() => setReady(true));
  }, []);

  const bankTotal = useMemo(() => balances.filter(x => x.account.kind === "bank").reduce((s,x) => s + x.balancePaise, 0), [balances]);
  const cardTotal = useMemo(() => balances.filter(x => x.account.kind === "credit_card").reduce((s,x) => s + x.balancePaise, 0), [balances]);
  const available = bankTotal - cardTotal;
  const monthTransactions = useMemo(() => transactionsForMonth(transactions, selectedMonth), [transactions, selectedMonth]);
  const monthSummary = useMemo(() => summarizeMonth(monthTransactions), [monthTransactions]);

  if (!ready) return <div className="loading">Preparing your private finance space…</div>;

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark">F</div><div><strong>Finance Hub</strong><span>Personal finance</span></div></div>
      <div className="nav-label">WORKSPACE</div>
      <nav>{([
        ["Overview", LayoutDashboard], ["Transactions", ReceiptText], ["Statements", FileUp], ["Accounts & cards", Wallet], ["Reports", Activity], ["Settings", Settings]
      ] as const).map(([label, Icon]) => <button key={label} className={`nav-item ${page===label?"active":""}`} onClick={() => setPage(label)}><Icon size={18}/>{label}</button>)}</nav>
      <div className="sidebar-bottom"><div className="privacy-note"><span className="privacy-dot"/> Your data stays on this device</div><button className="theme-button" onClick={() => setTheme(theme==="light"?"dark":"light")}>{theme==="light"?<Moon size={17}/>:<Sun size={17}/>} Switch to {theme==="light"?"dark":"light"} mode</button></div>
    </aside>

    <main className="main-content">
      <header className="topbar"><div className="mobile-brand">Finance Hub</div><div className="breadcrumb">Workspace <span>/</span> {page}</div><div className="top-actions"><span className="local-pill"><i/> Local storage</span><button className="icon-button" aria-label="Toggle theme" onClick={() => setTheme(theme==="light"?"dark":"light")}>{theme==="light"?<Moon size={18}/>:<Sun size={18}/>}</button><button className="primary-button" onClick={() => setShowAdd(true)}><Plus size={17}/> Add transaction</button></div></header>
      {page==="Overview" && <section className="page">
        <div className="page-heading"><div><p className="eyebrow">YOUR MONEY, AT A GLANCE</p><h1>Good overview.</h1><p className="subheading">Here’s where your finances stand right now.</p></div><MonthSelect value={selectedMonth} onChange={setSelectedMonth}/></div>
        <div className="hero-grid">
          <div className="hero-card"><div className="metric-label">Available to spend <span className="info-dot">i</span></div><div className="hero-amount">{formatINR(available)}</div><div className="hero-foot"><span className="positive-dot"/> Bank balances less card outstanding</div><div className="hero-decoration"/></div>
          <MetricCard label="Bank balances" value={formatINR(bankTotal)} icon={<Wallet size={18}/>} tone="green" detail="Across 2 accounts"/>
          <MetricCard label="Card outstanding" value={formatINR(cardTotal)} icon={<CreditCard size={18}/>} tone="orange" detail="Across 2 cards"/>
        </div>
        <div className="section-heading"><div><h2>Accounts overview</h2><p>Your connected financial accounts</p></div><button className="text-button" onClick={() => setPage("Accounts & cards")}>View all <span>→</span></button></div>
        <div className="account-grid">{balances.map(({account,balancePaise})=><div className="account-card" key={account.id}><div className="account-top"><div className={`account-icon ${account.kind==="credit_card"?"card-icon":""}`}>{account.kind==="credit_card"?<CreditCard size={19}/>:<Wallet size={19}/>}</div><span className="account-type">{account.kind==="credit_card"?"CREDIT CARD":"BANK ACCOUNT"}</span><button className="more" aria-label={`Edit ${account.name} account details`} onClick={()=>setShowAccountEditor(true)}>•••</button></div><div className="account-name">{account.institution}</div><div className="account-sub">{account.name}</div><div className="account-balance">{formatINR(balancePaise)}</div><div className="account-foot">{account.kind==="credit_card"?"Outstanding balance":"Available balance"} <span className={account.kind==="credit_card"?"negative":"positive"}>{account.kind==="credit_card"?"Liability":"Active"}</span></div></div>)}</div>
        <div className="section-heading transactions-heading"><div><h2>Recent transactions</h2><p>Your latest money movements</p></div><button className="text-button" onClick={() => setPage("Transactions")}>See transactions <span>→</span></button></div>
        <div className="table-card"><TransactionTable transactions={monthTransactions.slice(0, 8)} onEmpty={() => setShowAdd(true)}/></div>
        <div className="footnote">Balances are calculated from your opening balances and recorded ledger entries. Reconcile them against your bank statements regularly.</div>
      </section>}
      {page==="Transactions" && <section className="page"><div className="page-heading"><div><p className="eyebrow">MONEY MOVEMENTS</p><h1>Transactions</h1><p className="subheading">Every rupee, accounted for.</p></div><div className="heading-actions"><MonthSelect value={selectedMonth} onChange={setSelectedMonth}/><button className="primary-button" onClick={() => setShowAdd(true)}><Plus size={17}/> Add transaction</button></div></div><div className="table-card"><TransactionTable transactions={monthTransactions} onEmpty={() => setShowAdd(true)}/></div></section>}
      {page==="Statements" && <StatementImport onPosted={refresh}/>}
      {page==="Accounts & cards" && <section className="page"><div className="page-heading"><div><p className="eyebrow">YOUR FINANCIAL ACCOUNTS</p><h1>Accounts & cards</h1><p className="subheading">Track balances and card liabilities separately.</p></div><button className="secondary-button" onClick={()=>setShowAccountEditor(true)}>Edit account names</button></div><div className="account-grid">{balances.map(({account,balancePaise})=><div className="account-card" key={account.id}><div className="account-top"><div className={`account-icon ${account.kind==="credit_card"?"card-icon":""}`}>{account.kind==="credit_card"?<CreditCard size={19}/>:<Wallet size={19}/>}</div><span className="account-type">{account.kind==="credit_card"?"CREDIT CARD":"BANK ACCOUNT"}</span></div><div className="account-name">{account.institution}</div><div className="account-sub">{account.name}</div><div className="account-balance">{formatINR(balancePaise)}</div><div className="account-foot">{account.kind==="credit_card"?"Outstanding balance":"Calculated balance"} <span className={account.kind==="credit_card"?"negative":"positive"}>●</span></div></div>)}</div><div className="callout"><strong>Account labels</strong><p>Edit the institution and display name for each demo bank account and card. Names are stored locally on this device.</p></div></section>}
      {page==="Reports" && <section className="page"><div className="page-heading"><div><p className="eyebrow">UNDERSTAND YOUR MONEY</p><h1>Reports</h1><p className="subheading">Monthly income, spending and investing activity.</p></div><MonthSelect value={selectedMonth} onChange={setSelectedMonth}/></div><div className="hero-grid report-grid"><MetricCard label="Income" value={formatINR(monthSummary.incomePaise)} icon={<ArrowDownLeft size={18}/>} tone="green" detail="Income transactions"/><MetricCard label="Net expenses" value={formatINR(monthSummary.expensesPaise)} icon={<ArrowUpRight size={18}/>} tone="orange" detail="Purchases less refunds"/><MetricCard label="Investments" value={formatINR(monthSummary.investmentsPaise)} icon={<Activity size={18}/>} tone="green" detail="Contributions recorded"/></div><div className="callout"><strong>{formatMonth(selectedMonth)} cash flow</strong><p>{formatINR(monthSummary.incomePaise - monthSummary.expensesPaise - monthSummary.investmentsPaise)} remaining after expenses and investments. Transfers and card repayments are excluded to avoid counting the same money twice.</p></div></section>}
      {page==="Settings" && <section className="page"><div className="page-heading"><div><p className="eyebrow">PREFERENCES & DATA</p><h1>Settings</h1><p className="subheading">Your finance data belongs to you.</p></div></div><div className="settings-card"><div><strong>Appearance</strong><p>Choose a comfortable theme for Finance Hub.</p></div><div className="segmented"><button className={theme==="light"?"selected":""} onClick={()=>setTheme("light")}><Sun size={16}/> Light</button><button className={theme==="dark"?"selected":""} onClick={()=>setTheme("dark")}><Moon size={16}/> Dark</button></div></div><div className="settings-card"><div><strong>Storage</strong><p>Data is stored in this browser using IndexedDB. It is not synced between devices.</p></div><span className="local-pill"><i/> On this device</span></div><div className="settings-card clear-data-card"><div><strong>Clear all finance activity</strong><p>Remove all transactions, statement uploads, reconciliations, and saved card cycles. Account names and categories stay; all account opening balances reset to ₹0.</p></div><button className="danger-button" onClick={()=>{setClearConfirm(true);setClearPhrase("");setClearError("");}}>Clear all data</button></div>{clearConfirm&&<div className="modal-backdrop"><div className="modal" role="dialog" aria-modal="true" aria-labelledby="clear-data-title"><div className="modal-header"><div><p className="eyebrow">PERMANENT LOCAL RESET</p><h2 id="clear-data-title">Clear all finance activity?</h2></div><button className="icon-button" aria-label="Close clear data confirmation" onClick={()=>setClearConfirm(false)}><X size={19}/></button></div><p className="form-hint">This clears data only in this browser. It cannot be undone. Account names and categories will remain, and all account opening balances will become ₹0.</p><label className="clear-confirm-label">Type CLEAR ALL to confirm<input aria-label="Type CLEAR ALL to confirm" value={clearPhrase} onChange={e=>setClearPhrase(e.target.value)} autoComplete="off" /></label>{clearError&&<div className="form-error" role="alert">{clearError}</div>}<div className="modal-actions"><button className="secondary-button" onClick={()=>setClearConfirm(false)}>Cancel</button><button className="danger-button" disabled={clearPhrase!=="CLEAR ALL"} onClick={async()=>{try{await clearAllFinanceActivity(db);await refresh();setClearConfirm(false);setClearPhrase("");}catch(e){setClearError(e instanceof Error?e.message:"Could not clear local finance activity.");}}}>Clear permanently</button></div></div></div>}<div className="callout warning"><strong>Sample account labels</strong><p>The two banks and two cards are placeholders. Rename them in Accounts &amp; cards; clearing activity sets their balances to ₹0.</p></div></section>}
    </main>
    {showAdd && <AddTransaction onClose={()=>setShowAdd(false)} onSaved={async()=>{setShowAdd(false);await refresh();setPage("Transactions");}}/>}
    {showAccountEditor && <AccountEditor onClose={()=>setShowAccountEditor(false)} onSaved={async()=>{setShowAccountEditor(false);await refresh();}}/>}
  </div>;
}

function localDate() { const d=new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; }
function formatMonth(month:string) { return new Date(`${month}-01T00:00:00`).toLocaleDateString("en-IN",{month:"long",year:"numeric"}); }
function MonthSelect({value,onChange}:{value:string;onChange:(month:string)=>void}) {
  const options=Array.from({length:36},(_,i)=>{const d=new Date();d.setDate(1);d.setMonth(d.getMonth()-i);const value=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`;return {value,label:formatMonth(value)};});
  if(!options.some(o=>o.value===value)) options.unshift({value,label:formatMonth(value)});
  return <label className="month-select-label"><span className="sr-only">Select month</span><select className="date-chip" aria-label="Select month" value={value} onChange={e=>onChange(e.target.value)}>{options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select></label>;
}

function AccountEditor({onClose,onSaved}:{onClose:()=>void;onSaved:()=>void}) {
  const [accounts,setAccounts]=useState<FinancialAccount[]>([]);
  const [error,setError]=useState("");const [saving,setSaving]=useState(false);
  useEffect(()=>{db.accounts.toArray().then(setAccounts);},[]);
  function update(id:string,key:"institution"|"name",value:string){setAccounts(current=>current.map(a=>a.id===id?{...a,[key]:value}:a));}
  async function save(){setError("");if(accounts.some(a=>!a.institution.trim()||!a.name.trim())){setError("Enter both an institution and a display name for every account.");return;}setSaving(true);try{await db.transaction("rw",db.accounts,async()=>{await db.accounts.bulkPut(accounts);});onSaved();}catch(e){setError(e instanceof Error?e.message:"Could not save account names.");}finally{setSaving(false);}}
  return <div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}><div className="modal"><div className="modal-header"><div><p className="eyebrow">ACCOUNT DETAILS</p><h2>Edit account names</h2></div><button className="icon-button" aria-label="Close account editor" onClick={onClose}><X size={19}/></button></div><p className="form-hint">These labels are saved only in this browser. Balances and transactions are unchanged.</p>{accounts.map(account=><div className="account-edit-row" key={account.id}><strong>{account.kind==="credit_card"?"Credit card":"Bank account"}</strong><label>Bank / issuer<input aria-label={`${account.name} institution`} value={account.institution} onChange={e=>update(account.id,"institution",e.target.value)} /></label><label>Display name<input aria-label={`${account.name} display name`} value={account.name} onChange={e=>update(account.id,"name",e.target.value)} /></label></div>)}{error&&<div className="form-error" role="alert">{error}</div>}<div className="modal-actions"><button className="secondary-button" onClick={onClose}>Cancel</button><button className="primary-button" disabled={saving||!accounts.length} onClick={save}>{saving?"Saving…":"Save names"}</button></div></div></div>;
}

function MetricCard({label,value,icon,tone,detail}:{label:string;value:string;icon:React.ReactNode;tone:string;detail:string}) {
  return <div className="metric-card"><div className="metric-card-top"><span>{label}</span><div className={`small-icon ${tone}`}>{icon}</div></div><div className="metric-value">{value}</div><div className="metric-detail">{detail}</div></div>;
}

function TransactionTable({transactions,onEmpty}:{transactions:FinanceTransaction[];onEmpty:()=>void}) {
  if (!transactions.length) return <div className="empty-table"><ReceiptText size={24}/><strong>No transactions yet</strong><span>Add your first transaction to start tracking.</span><button className="text-button" onClick={onEmpty}>Add a transaction →</button></div>;
  return <div className="table-scroll"><table><thead><tr><th>DESCRIPTION</th><th>DATE</th><th>TYPE</th><th className="align-right">AMOUNT</th></tr></thead><tbody>{transactions.map(t=><tr key={t.id}><td><div className="transaction-name"><div className="transaction-symbol">{t.kind==="income"||t.kind==="refund"?<ArrowDownLeft size={16}/>:t.kind==="transfer"?<ArrowLeftRight size={16}/>:t.kind==="opening_balance"?<Wallet size={16}/>:<ArrowUpRight size={16}/>}</div><div><strong>{t.description}</strong><span>{t.entrySource==="manual"?"Manual entry":"Statement import"}</span></div></div></td><td>{new Date(t.date+"T00:00:00").toLocaleDateString("en-IN",{day:"2-digit",month:"short",year:"numeric"})}</td><td><span className="type-pill">{t.kind.replace("_"," ")}</span></td><td className={`align-right amount ${t.kind==="income"||t.kind==="refund"?"positive":""}`}>{t.kind==="opening_balance"?"":t.kind==="income"||t.kind==="refund"?"+":"−"}{formatINR(t.amountPaise)}</td></tr>)}</tbody></table></div>;
}

function AddTransaction({onClose,onSaved}:{onClose:()=>void;onSaved:()=>void}) {
  const [kind,setKind]=useState<"income"|"expense"|"transfer"|"investment">("expense");
  const [description,setDescription]=useState("");
  const [amount,setAmount]=useState("");
  const [date,setDate]=useState(localDate());
  const [accountId,setAccountId]=useState("bank-a");
  const [destinationId,setDestinationId]=useState("bank-b");
  const [categoryId,setCategoryId]=useState("food");
  const [error,setError]=useState("");
  const [saving,setSaving]=useState(false);
  const [accounts,setAccounts]=useState<{id:string;name:string;kind:string}[]>([]);
  const [categories,setCategories]=useState<{id:string;name:string;kind:string}[]>([]);
  useEffect(()=>{db.accounts.toArray().then(setAccounts);db.categories.toArray().then(setCategories);},[]);
  const filteredCategories=categories.filter(c=>c.kind===(kind==="income"?"income":kind==="investment"?"investment":"expense"));
  useEffect(()=>{if(filteredCategories.length&&!filteredCategories.some(c=>c.id===categoryId))setCategoryId(filteredCategories[0].id);},[filteredCategories,categoryId]);
  async function save() {
    setError("");
    try {
      if (!description.trim()) throw new Error("Add a description.");
      const paise=rupeesToPaise(amount);
      if (!paise) throw new Error("Amount must be greater than zero.");
      const id=crypto.randomUUID();
      const transaction:FinanceTransaction={id,date,description:description.trim(),kind,amountPaise:paise,categoryId:kind==="transfer"?undefined:categoryId,sourceAccountId:accountId,destinationAccountId:kind==="transfer"?destinationId:undefined,entrySource:"manual",status:"posted",createdAt:new Date().toISOString()};
      let postings;
      if(kind==="income") postings=[makePosting(accountId,"assets:bank","debit",paise),makePosting(undefined,`income:${categoryId||"other"}`,"credit",paise)];
      else if(kind==="expense") postings=[makePosting(undefined,`expenses:${categoryId||"general"}`,"debit",paise),makePosting(accountId,"assets:bank","credit",paise)];
      else if(kind==="investment") postings=[makePosting(undefined,"assets:investment","debit",paise),makePosting(accountId,"assets:bank","credit",paise)];
      else {
        if(accountId===destinationId) throw new Error("Choose two different accounts for a transfer.");
        postings=[makePosting(destinationId,"assets:bank","debit",paise),makePosting(accountId,"assets:bank","credit",paise)];
      }
      setSaving(true);
      await postTransaction(transaction,postings);
      onSaved();
    } catch(e) { setError(e instanceof Error?e.message:"Could not save transaction."); }
    finally { setSaving(false); }
  }
  return <div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}><div className="modal"><div className="modal-header"><div><p className="eyebrow">NEW ENTRY</p><h2>Add transaction</h2></div><button className="icon-button" aria-label="Close transaction form" onClick={onClose}><X size={19}/></button></div><div className="kind-tabs">{(["expense","income","transfer","investment"] as const).map(k=><button className={kind===k?"selected":""} key={k} onClick={()=>setKind(k)}>{k[0].toUpperCase()+k.slice(1)}</button>)}</div><label>Description<input value={description} onChange={e=>setDescription(e.target.value)} placeholder="e.g. Groceries, salary, rent"/></label><div className="form-row"><label>Amount (₹)<input inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)} placeholder="0.00"/></label><label>Date<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label></div><label>{kind==="transfer"?"From account":"Paid from / credited to"}<select value={accountId} onChange={e=>setAccountId(e.target.value)}>{accounts.filter(a=>a.kind==="bank").map(a=><option key={a.id} value={a.id}>{a.name} · {a.id}</option>)}</select></label>{kind==="transfer"?<label>To account<select value={destinationId} onChange={e=>setDestinationId(e.target.value)}>{accounts.filter(a=>a.kind==="bank").map(a=><option key={a.id} value={a.id}>{a.name} · {a.id}</option>)}</select></label>:<label>Category<select value={categoryId} onChange={e=>setCategoryId(e.target.value)}>{filteredCategories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}{error&&<div className="form-error">{error}</div>}<div className="modal-actions"><button className="secondary-button" onClick={onClose}>Cancel</button><button className="primary-button" disabled={saving} onClick={save}>{saving?"Saving…":"Save transaction"}</button></div><p className="form-hint">Entries are saved locally. Transfers move money between accounts and are not counted as expenses.</p></div></div>;
}
