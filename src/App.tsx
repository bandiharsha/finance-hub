import { useEffect, useMemo, useState } from "react";
import { Activity, ArrowDownLeft, ArrowLeftRight, ArrowUpRight, ChevronDown, CreditCard, FileUp, LayoutDashboard, Menu, Moon, Plus, ReceiptText, Settings, Sun, Wallet, X } from "lucide-react";
import { db, seedDemoData } from "./db";
import { calculateAllBalances, makePosting, postTransaction } from "./lib/ledger";
import { formatINR, rupeesToPaise } from "./lib/money";
import { summarizeMonth, transactionsForMonth } from "./lib/reports";
import { clearAllFinanceActivity } from "./lib/clearData";
import type { CardProfile, FinanceTransaction, FinancialAccount } from "./types";
import StatementImport from "./StatementImport";
import AddAccount from "./AddAccount";
import Investments from "./Investments";
import { calculateInvestmentHoldings } from "./lib/investments";

type Page = "Overview" | "Transactions" | "Statements" | "Accounts & cards" | "Reports" | "Settings" | "Stocks & ETFs" | "FDs" | "MFs & SIPs" | "NPS";
type BalanceRow = Awaited<ReturnType<typeof calculateAllBalances>>[number];

export default function App() {
  const [page, setPage] = useState<Page>("Overview");
  const [trackingOpen, setTrackingOpen] = useState(true);
  const [investmentOpen, setInvestmentOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">(() => (localStorage.getItem("fh-theme") as "light"|"dark") || "light");
  const [balances, setBalances] = useState<BalanceRow[]>([]);
  const [investmentValue, setInvestmentValue] = useState(0);
  const [overviewMetrics, setOverviewMetrics] = useState<string[]>(() => JSON.parse(localStorage.getItem("fh-overview-metrics") || '["Bank balances","Card outstanding","Net worth","Allocation"]'));
  const [transactions, setTransactions] = useState<FinanceTransaction[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [showAccountEditor, setShowAccountEditor] = useState(false);
  const [showAddAccount, setShowAddAccount] = useState(false);
  const [selectedMonth, setSelectedMonth] = useState(() => localDate().slice(0, 7));
  const [ready, setReady] = useState(false);
  const [clearConfirm, setClearConfirm] = useState(false);
  const [clearPhrase, setClearPhrase] = useState("");
  const [clearError, setClearError] = useState("");

  async function refresh() {
    setBalances(await calculateAllBalances());
    setTransactions(await db.transactions.orderBy("date").reverse().toArray());
    const holdings = await calculateInvestmentHoldings();
    setInvestmentValue(holdings.reduce((sum, holding) => sum + holding.currentValuePaise, 0));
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
  const netWorth = bankTotal + investmentValue - cardTotal;
  const overviewOptions = ["Bank balances", "Card outstanding", "Available to spend", "Net worth", "Allocation"];
  const monthTransactions = useMemo(() => transactionsForMonth(transactions, selectedMonth), [transactions, selectedMonth]);
  const monthSummary = useMemo(() => summarizeMonth(monthTransactions), [monthTransactions]);

  if (!ready) return <div className="loading">Preparing your private finance space…</div>;

  return <div className="app-shell">
    <aside className={`sidebar ${mobileNavOpen?"sidebar-open":""}`}>
      <div className="brand"><div className="brand-mark">F</div><div><strong>Finance Hub</strong><span>Personal finance</span></div></div>
      <button className="nav-item nav-section" onClick={()=>setTrackingOpen(v=>!v)}><LayoutDashboard size={18}/>Tracking<ChevronDown className={trackingOpen?"chevron-open":""} size={15}/></button>
      {trackingOpen&&<nav>{([["Overview",LayoutDashboard],["Transactions",ReceiptText],["Statements",FileUp],["Accounts & cards",Wallet],["Reports",Activity]] as const).map(([label,Icon])=><button key={label} className={`nav-item nav-child ${page===label?"active":""}`} onClick={()=>{setPage(label);setMobileNavOpen(false)}}><Icon size={17}/>{label}</button>)}</nav>}
      <button className="nav-item nav-section" onClick={()=>setInvestmentOpen(v=>!v)}><Activity size={18}/>Investment<ChevronDown className={investmentOpen?"chevron-open":""} size={15}/></button>
      {investmentOpen&&<nav>{([["Stocks & ETFs",Activity],["FDs",Wallet],["MFs & SIPs",Activity],["NPS",Activity]] as const).map(([label,Icon])=><button key={label} className={`nav-item nav-child ${page===label?"active":""}`} onClick={()=>{setPage(label);setMobileNavOpen(false)}}><Icon size={17}/>{label}</button>)}</nav>}
      <button className={`nav-item nav-section ${page==="Settings"?"active":""}`} onClick={()=>{setPage("Settings");setMobileNavOpen(false)}}><Settings size={18}/>Settings</button>
      <div className="sidebar-bottom"><div className="privacy-note"><span className="privacy-dot"/> Your data stays on this device</div><button className="theme-button" onClick={() => setTheme(theme==="light"?"dark":"light")}>{theme==="light"?<Moon size={17}/>:<Sun size={17}/>} Switch to {theme==="light"?"dark":"light"} mode</button></div>
    </aside>

    <main className="main-content">
      <header className="topbar"><button className="icon-button mobile-menu" aria-label={mobileNavOpen?"Close navigation":"Open navigation"} onClick={()=>setMobileNavOpen(v=>!v)}>{mobileNavOpen?<X size={18}/>:<Menu size={18}/>}</button><div className="mobile-brand">Finance Hub</div><div className="breadcrumb">Workspace <span>/</span> {page}</div><div className="top-actions"><span className="local-pill"><i/> Local storage</span><button className="icon-button" aria-label="Toggle theme" onClick={() => setTheme(theme==="light"?"dark":"light")}>{theme==="light"?<Moon size={18}/>:<Sun size={18}/>}</button>{(page==="Transactions"||page==="Overview")&&<button className="primary-button" onClick={() => setShowAdd(true)}><Plus size={17}/> Add transaction</button>}</div></header>
      {page==="Overview" && <section className="page">
        <div className="page-heading"><div><p className="eyebrow">YOUR MONEY, AT A GLANCE</p><h1>Good overview.</h1><p className="subheading">Here’s where your finances stand right now.</p></div><MonthSelect value={selectedMonth} onChange={setSelectedMonth}/></div>
        <div className="overview-choices" aria-label="Choose Overview metrics">{overviewOptions.map(option=><label key={option}><input type="checkbox" checked={overviewMetrics.includes(option)} onChange={e=>{const next=e.target.checked?[...overviewMetrics,option]:overviewMetrics.filter(x=>x!==option);setOverviewMetrics(next);localStorage.setItem("fh-overview-metrics",JSON.stringify(next));}}/>{option}</label>)}</div>
        <div className="hero-grid">{overviewMetrics.includes("Available to spend")&&<div className="hero-card"><div className="metric-label">Available to spend</div><div className="hero-amount">{formatINR(available)}</div><div className="hero-foot"><span className="positive-dot"/> Bank balances less card outstanding</div><div className="hero-decoration"/></div>}{overviewMetrics.includes("Bank balances")&&<MetricCard label="Bank balances" value={formatINR(bankTotal)} icon={<Wallet size={18}/>} tone="green" detail="Across active bank accounts"/>}{overviewMetrics.includes("Card outstanding")&&<MetricCard label="Card outstanding" value={formatINR(cardTotal)} icon={<CreditCard size={18}/>} tone="orange" detail="Across active cards"/>}{overviewMetrics.includes("Net worth")&&<MetricCard label="Net worth" value={formatINR(netWorth)} icon={<Activity size={18}/>} tone="green" detail="Bank + investments − card liabilities"/>}{overviewMetrics.includes("Allocation")&&<MetricCard label="Investment allocation" value={formatINR(investmentValue)} icon={<Activity size={18}/>} tone="green" detail={`${bankTotal+investmentValue>0?Math.round(investmentValue/(bankTotal+investmentValue)*100):0}% of tracked assets · manual valuations`}/>}</div>
        <div className="section-heading"><div><h2>Accounts overview</h2><p>Your connected financial accounts</p></div><button className="text-button" onClick={() => setPage("Accounts & cards")}>View all <span>→</span></button></div>
        <div className="account-grid">{balances.map(({account,balancePaise})=><div className="account-card" key={account.id}><div className="account-top"><div className={`account-icon ${account.kind==="credit_card"?"card-icon":""}`}>{account.kind==="credit_card"?<CreditCard size={19}/>:<Wallet size={19}/>}</div><span className="account-type">{account.kind==="credit_card"?"CREDIT CARD":"BANK ACCOUNT"}</span><button className="more" aria-label={`Edit ${account.name} account details`} onClick={()=>setShowAccountEditor(true)}>•••</button></div><div className="account-name">{account.institution}</div><div className="account-sub">{account.name}</div><div className="account-balance">{formatINR(balancePaise)}</div><div className="account-foot">{account.kind==="credit_card"?"Outstanding balance":"Available balance"} <span className={account.kind==="credit_card"?"negative":"positive"}>{account.kind==="credit_card"?"Liability":"Active"}</span></div></div>)}</div>
        <div className="section-heading transactions-heading"><div><h2>Recent transactions</h2><p>Your latest money movements</p></div><button className="text-button" onClick={() => setPage("Transactions")}>See transactions <span>→</span></button></div>
        <div className="table-card"><TransactionTable transactions={monthTransactions.slice(0, 8)} onEmpty={() => setShowAdd(true)}/></div>
        <div className="footnote">Balances are calculated from your opening balances and recorded ledger entries. Reconcile them against your bank statements regularly.</div>
      </section>}
      {page==="Transactions" && <section className="page"><div className="page-heading"><div><p className="eyebrow">MONEY MOVEMENTS</p><h1>Transactions</h1><p className="subheading">Every rupee, accounted for.</p></div><div className="heading-actions"><MonthSelect value={selectedMonth} onChange={setSelectedMonth}/><button className="primary-button" onClick={() => setShowAdd(true)}><Plus size={17}/> Add transaction</button></div></div><div className="table-card"><TransactionTable transactions={monthTransactions} onEmpty={() => setShowAdd(true)}/></div></section>}
      {page==="Statements" && <StatementImport onPosted={refresh}/>}
      {(["Stocks & ETFs","FDs","MFs & SIPs","NPS"] as Page[]).includes(page) && <Investments onChanged={refresh} section={page as "Stocks & ETFs"|"FDs"|"MFs & SIPs"|"NPS"}/>}
      {page==="Accounts & cards" && <section className="page"><div className="page-heading"><div><p className="eyebrow">YOUR FINANCIAL ACCOUNTS</p><h1>Accounts & cards</h1><p className="subheading">Track balances and card liabilities separately.</p></div><div className="heading-actions"><button className="secondary-button" onClick={()=>setShowAccountEditor(true)}>Edit account setup</button><button className="primary-button" onClick={()=>setShowAddAccount(true)}><Plus size={17}/> Add account</button></div></div><div className="account-grid">{balances.map(({account,balancePaise})=><div className="account-card" key={account.id}><div className="account-top"><div className={`account-icon ${account.kind==="credit_card"?"card-icon":""}`}>{account.kind==="credit_card"?<CreditCard size={19}/>:<Wallet size={19}/>}</div><span className="account-type">{account.kind==="credit_card"?"CREDIT CARD":"BANK ACCOUNT"}</span>{!account.isActive&&<span className="local-pill">Archived</span>}</div><div className="account-name">{account.institution}</div><div className="account-sub">{account.name}</div><div className="account-balance">{formatINR(balancePaise)}</div><div className="account-foot">{account.kind==="credit_card"?"Outstanding balance":"Calculated balance"} <span className={account.kind==="credit_card"?"negative":"positive"}>●</span></div></div>)}</div><div className="callout"><strong>Account setup</strong><p>Create banks and cards, set opening balances and card details, or archive old accounts. Archived accounts keep their history and balances.</p></div></section>}
      {page==="Reports" && <section className="page"><div className="page-heading"><div><p className="eyebrow">UNDERSTAND YOUR MONEY</p><h1>Reports</h1><p className="subheading">Monthly income, spending and investing activity.</p></div><MonthSelect value={selectedMonth} onChange={setSelectedMonth}/></div><div className="hero-grid report-grid"><MetricCard label="Income" value={formatINR(monthSummary.incomePaise)} icon={<ArrowDownLeft size={18}/>} tone="green" detail="Income transactions"/><MetricCard label="Net expenses" value={formatINR(monthSummary.expensesPaise)} icon={<ArrowUpRight size={18}/>} tone="orange" detail="Purchases less refunds"/><MetricCard label="Investments" value={formatINR(monthSummary.investmentsPaise)} icon={<Activity size={18}/>} tone="green" detail="Contributions recorded"/></div><div className="callout"><strong>{formatMonth(selectedMonth)} cash flow</strong><p>{formatINR(monthSummary.incomePaise - monthSummary.expensesPaise - monthSummary.investmentsPaise)} remaining after expenses and investments. Transfers and card repayments are excluded to avoid counting the same money twice.</p></div></section>}
      {page==="Settings" && <section className="page"><div className="page-heading"><div><p className="eyebrow">PREFERENCES & DATA</p><h1>Settings</h1><p className="subheading">Your finance data belongs to you.</p></div></div><div className="settings-card"><div><strong>Appearance</strong><p>Choose a comfortable theme for Finance Hub.</p></div><div className="segmented"><button className={theme==="light"?"selected":""} onClick={()=>setTheme("light")}><Sun size={16}/> Light</button><button className={theme==="dark"?"selected":""} onClick={()=>setTheme("dark")}><Moon size={16}/> Dark</button></div></div><div className="settings-card"><div><strong>Storage</strong><p>Data is stored in this browser using IndexedDB. It is not synced between devices.</p></div><span className="local-pill"><i/> On this device</span></div><div className="settings-card clear-data-card"><div><strong>Clear all finance activity</strong><p>Remove all transactions, statement uploads, reconciliations, and saved card cycles. Account names and categories stay; all account opening balances reset to ₹0.</p></div><button className="danger-button" onClick={()=>{setClearConfirm(true);setClearPhrase("");setClearError("");}}>Clear all data</button></div>{clearConfirm&&<div className="modal-backdrop"><div className="modal" role="dialog" aria-modal="true" aria-labelledby="clear-data-title"><div className="modal-header"><div><p className="eyebrow">PERMANENT LOCAL RESET</p><h2 id="clear-data-title">Clear all finance activity?</h2></div><button className="icon-button" aria-label="Close clear data confirmation" onClick={()=>setClearConfirm(false)}><X size={19}/></button></div><p className="form-hint">This clears data only in this browser. It cannot be undone. Account names and categories will remain, and all account opening balances will become ₹0.</p><label className="clear-confirm-label">Type CLEAR ALL to confirm<input aria-label="Type CLEAR ALL to confirm" value={clearPhrase} onChange={e=>setClearPhrase(e.target.value)} autoComplete="off" /></label>{clearError&&<div className="form-error" role="alert">{clearError}</div>}<div className="modal-actions"><button className="secondary-button" onClick={()=>setClearConfirm(false)}>Cancel</button><button className="danger-button" disabled={clearPhrase!=="CLEAR ALL"} onClick={async()=>{try{await clearAllFinanceActivity(db);await refresh();setClearConfirm(false);setClearPhrase("");}catch(e){setClearError(e instanceof Error?e.message:"Could not clear local finance activity.");}}}>Clear permanently</button></div></div></div>}<div className="callout warning"><strong>Sample account labels</strong><p>The two banks and two cards are placeholders. Rename them in Accounts &amp; cards; clearing activity sets their balances to ₹0.</p></div></section>}
    </main>
    {showAdd && <AddTransaction onClose={()=>setShowAdd(false)} onInvestments={()=>setPage("MFs & SIPs")} onSaved={async()=>{setShowAdd(false);await refresh();setPage("Transactions");}}/>}
    {showAddAccount && <AddAccount onClose={()=>setShowAddAccount(false)} onSaved={async()=>{setShowAddAccount(false);await refresh();}}/>}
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
  type Draft = { account: FinancialAccount; openingBalance: string; openingDate: string; creditLimit: string; statementDay: string; dueDay: string; paymentAccountId: string };
  const [drafts,setDrafts]=useState<Draft[]>([]);
  const [error,setError]=useState("");const [saving,setSaving]=useState(false);
  useEffect(()=>{void (async()=>{const accounts=await db.accounts.toArray();const profiles=await db.cardProfiles.toArray();setDrafts(accounts.map(account=>{const profile=profiles.find(p=>p.accountId===account.id);return {account,openingBalance:(account.openingBalancePaise/100).toFixed(2),openingDate:account.openingDate,creditLimit:((profile?.creditLimitPaise??account.creditLimitPaise??0)/100).toFixed(2),statementDay:String(profile?.statementDay??1),dueDay:String(profile?.dueDay??15),paymentAccountId:profile?.paymentAccountId??""};}));})();},[]);
  function update(id:string,patch:Partial<Draft>){setDrafts(current=>current.map(d=>d.account.id===id?{...d,...patch}:d));}
  async function save(){setError("");try{if(drafts.some(d=>!d.account.institution.trim()||!d.account.name.trim()))throw new Error("Enter both an institution and display name for every account.");const prepared=drafts.map(d=>{const openingBalancePaise=rupeesToPaise(d.openingBalance);const creditLimitPaise=rupeesToPaise(d.creditLimit);const parsedDate=new Date(`${d.openingDate}T00:00:00.000Z`);if(!/^\d{4}-\d{2}-\d{2}$/.test(d.openingDate)||Number.isNaN(parsedDate.getTime())||parsedDate.toISOString().slice(0,10)!==d.openingDate)throw new Error("Choose a valid opening balance date.");const statementDay=Number(d.statementDay);const dueDay=Number(d.dueDay);if(d.account.kind==="credit_card"&&(!Number.isInteger(statementDay)||statementDay<1||statementDay>31||!Number.isInteger(dueDay)||dueDay<1||dueDay>31))throw new Error("Card statement and due days must be between 1 and 31.");if(d.paymentAccountId&&!drafts.some(x=>x.account.id===d.paymentAccountId&&x.account.kind==="bank"))throw new Error("Choose a bank account for card repayments.");return {draft:d,openingBalancePaise,creditLimitPaise,statementDay,dueDay};});setSaving(true);await db.transaction("rw",[db.accounts,db.transactions,db.postings,db.cardProfiles],async()=>{for(const item of prepared){const {draft,openingBalancePaise,creditLimitPaise,statementDay,dueDay}=item;const account={...draft.account,openingBalancePaise,openingDate:draft.openingDate,...(draft.account.kind==="credit_card"?{creditLimitPaise}:{})};await db.accounts.put(account);const transactionId=`opening-${account.id}`;await db.postings.where("transactionId").equals(transactionId).delete();if(openingBalancePaise===0){await db.transactions.delete(transactionId);}else{const positive=openingBalancePaise>0;const balanceSide=account.kind==="credit_card"?(positive?"credit":"debit"):(positive?"debit":"credit");await db.transactions.put({id:transactionId,date:draft.openingDate,description:"Opening balance",kind:"opening_balance",amountPaise:Math.abs(openingBalancePaise),sourceAccountId:account.id,entrySource:"manual",status:"posted",createdAt:account.createdAt});await db.postings.bulkAdd([{id:`${transactionId}-p1`,transactionId,accountId:account.id,ledgerAccount:account.kind==="credit_card"?"liabilities:credit_card":`assets:${account.kind}`,side:balanceSide,amountPaise:Math.abs(openingBalancePaise)},{id:`${transactionId}-p2`,transactionId,ledgerAccount:"equity:opening_balances",side:balanceSide==="debit"?"credit":"debit",amountPaise:Math.abs(openingBalancePaise)}]);}if(account.kind==="credit_card"){await db.cardProfiles.put({accountId:account.id,statementDay,dueDay,creditLimitPaise,paymentAccountId:draft.paymentAccountId||undefined} satisfies CardProfile);}}});onSaved();}catch(e){setError(e instanceof Error?e.message:"Could not save account setup.");}finally{setSaving(false);}}
  return <div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}><div className="modal account-setup-modal"><div className="modal-header"><div><p className="eyebrow">ACCOUNT SETUP</p><h2>Starting balances &amp; card details</h2></div><button className="icon-button" aria-label="Close account editor" onClick={onClose}><X size={19}/></button></div><p className="form-hint">Opening balances are recorded against opening equity, not as income or expenses. Choose the date the balance applies; set it before the earliest transaction you will enter or import.</p>{drafts.map(d=><div className="account-edit-row" key={d.account.id}><div className="account-editor-heading"><strong>{d.account.kind==="credit_card"?"Credit card":"Bank account"} · {d.account.institution}</strong><button type="button" className="text-button" onClick={()=>update(d.account.id,{account:{...d.account,isActive:!d.account.isActive}})}>{d.account.isActive?"Archive account":"Reactivate account"}</button></div><div className="form-row"><label>Bank / issuer<input aria-label={`${d.account.name} institution`} value={d.account.institution} onChange={e=>update(d.account.id,{account:{...d.account,institution:e.target.value}})} /></label><label>Display name<input aria-label={`${d.account.name} display name`} value={d.account.name} onChange={e=>update(d.account.id,{account:{...d.account,name:e.target.value}})} /></label></div><div className="form-row"><label>{d.account.kind==="credit_card"?"Current outstanding balance":"Opening bank balance"} (₹)<input aria-label={`${d.account.name} opening balance`} inputMode="decimal" value={d.openingBalance} onChange={e=>update(d.account.id,{openingBalance:e.target.value})} /></label><label>Balance as of<input aria-label={`${d.account.name} opening date`} type="date" value={d.openingDate} onChange={e=>update(d.account.id,{openingDate:e.target.value})} /></label></div>{d.account.kind==="credit_card"&&<><div className="form-row"><label>Credit limit (₹)<input aria-label={`${d.account.name} credit limit`} inputMode="decimal" value={d.creditLimit} onChange={e=>update(d.account.id,{creditLimit:e.target.value})}/></label><label>Statement closing day<input aria-label={`${d.account.name} statement day`} type="number" min="1" max="31" value={d.statementDay} onChange={e=>update(d.account.id,{statementDay:e.target.value})}/></label></div><div className="form-row"><label>Payment due day<input aria-label={`${d.account.name} due day`} type="number" min="1" max="31" value={d.dueDay} onChange={e=>update(d.account.id,{dueDay:e.target.value})}/></label><label>Repayment bank<select aria-label={`${d.account.name} repayment bank`} value={d.paymentAccountId} onChange={e=>update(d.account.id,{paymentAccountId:e.target.value})}><option value="">Choose bank</option>{drafts.filter(x=>x.account.kind==="bank").map(x=><option key={x.account.id} value={x.account.id}>{x.account.institution} · {x.account.name}</option>)}</select></label></div></>}</div>)}{error&&<div className="form-error" role="alert">{error}</div>}<div className="modal-actions"><button className="secondary-button" onClick={onClose}>Cancel</button><button className="primary-button" disabled={saving||!drafts.length} onClick={()=>void save()}>{saving?"Saving…":"Save account setup"}</button></div></div></div>;
}

function MetricCard({label,value,icon,tone,detail}:{label:string;value:string;icon:React.ReactNode;tone:string;detail:string}) {
  return <div className="metric-card"><div className="metric-card-top"><span>{label}</span><div className={`small-icon ${tone}`}>{icon}</div></div><div className="metric-value">{value}</div><div className="metric-detail">{detail}</div></div>;
}

function TransactionTable({transactions,onEmpty}:{transactions:FinanceTransaction[];onEmpty:()=>void}) {
  if (!transactions.length) return <div className="empty-table"><ReceiptText size={24}/><strong>No transactions yet</strong><span>Add your first transaction to start tracking.</span><button className="text-button" onClick={onEmpty}>Add a transaction →</button></div>;
  return <div className="table-scroll"><table><thead><tr><th>DESCRIPTION</th><th>DATE</th><th>TYPE</th><th className="align-right">AMOUNT</th></tr></thead><tbody>{transactions.map(t=><tr key={t.id}><td><div className="transaction-name"><div className="transaction-symbol">{t.kind==="income"||t.kind==="refund"?<ArrowDownLeft size={16}/>:t.kind==="transfer"?<ArrowLeftRight size={16}/>:t.kind==="opening_balance"?<Wallet size={16}/>:<ArrowUpRight size={16}/>}</div><div><strong>{t.description}</strong><span>{t.entrySource==="manual"?"Manual entry":"Statement import"}</span></div></div></td><td>{new Date(t.date+"T00:00:00").toLocaleDateString("en-IN",{day:"2-digit",month:"short",year:"numeric"})}</td><td><span className="type-pill">{t.kind.replace("_"," ")}</span></td><td className={`align-right amount ${t.kind==="income"||t.kind==="refund"?"positive":""}`}>{t.kind==="opening_balance"?"":t.kind==="income"||t.kind==="refund"?"+":"−"}{formatINR(t.amountPaise)}</td></tr>)}</tbody></table></div>;
}

function AddTransaction({onClose,onSaved,onInvestments}:{onClose:()=>void;onSaved:()=>void;onInvestments:()=>void}) {
  const [kind,setKind]=useState<"income"|"expense"|"transfer">("expense");
  const [description,setDescription]=useState("");
  const [amount,setAmount]=useState("");
  const [date,setDate]=useState(localDate());
  const [accountId,setAccountId]=useState("bank-a");
  const [destinationId,setDestinationId]=useState("bank-b");
  const [categoryId,setCategoryId]=useState("food");
  const [error,setError]=useState("");
  const [saving,setSaving]=useState(false);
  const [accounts,setAccounts]=useState<{id:string;name:string;kind:string;isActive:boolean}[]>([]);
  const [categories,setCategories]=useState<{id:string;name:string;kind:string}[]>([]);
  useEffect(()=>{db.accounts.toArray().then(setAccounts);db.categories.toArray().then(setCategories);},[]);
  const filteredCategories=categories.filter(c=>c.kind===(kind==="income"?"income":"expense"));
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
  return <div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}><div className="modal"><div className="modal-header"><div><p className="eyebrow">NEW ENTRY</p><h2>Add transaction</h2></div><button className="icon-button" aria-label="Close transaction form" onClick={onClose}><X size={19}/></button></div><div className="kind-tabs">{(["expense","income","transfer"] as const).map(k=><button className={kind===k?"selected":""} key={k} onClick={()=>setKind(k)}>{k[0].toUpperCase()+k.slice(1)}</button>)}</div><button className="text-button" onClick={()=>{onClose();onInvestments();}}>Record an investment →</button><label>Description<input value={description} onChange={e=>setDescription(e.target.value)} placeholder="e.g. Groceries, salary, rent"/></label><div className="form-row"><label>Amount (₹)<input inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)} placeholder="0.00"/></label><label>Date<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label></div><label>{kind==="transfer"?"From account":"Paid from / credited to"}<select value={accountId} onChange={e=>setAccountId(e.target.value)}>{accounts.filter(a=>a.kind==="bank"&&a.isActive).map(a=><option key={a.id} value={a.id}>{a.name} · {a.id}</option>)}</select></label>{kind==="transfer"?<label>To account<select value={destinationId} onChange={e=>setDestinationId(e.target.value)}>{accounts.filter(a=>a.kind==="bank"&&a.isActive).map(a=><option key={a.id} value={a.id}>{a.name} · {a.id}</option>)}</select></label>:<label>Category<select value={categoryId} onChange={e=>setCategoryId(e.target.value)}>{filteredCategories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}{error&&<div className="form-error">{error}</div>}<div className="modal-actions"><button className="secondary-button" onClick={onClose}>Cancel</button><button className="primary-button" disabled={saving} onClick={save}>{saving?"Saving…":"Save transaction"}</button></div><p className="form-hint">Entries are saved locally. Transfers move money between accounts and are not counted as expenses.</p></div></div>;
}
