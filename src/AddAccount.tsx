import { useEffect, useState } from "react";
import { db } from "./db";
import { rupeesToPaise } from "./lib/money";
import { createFinancialAccount } from "./lib/accounts";
import type { FinancialAccount } from "./types";

export default function AddAccount({ onClose, onSaved }: { onClose: () => void; onSaved: () => Promise<void> }) {
  const [kind, setKind] = useState<"bank" | "credit_card">("bank");
  const [name, setName] = useState("");
  const [institution, setInstitution] = useState("");
  const [openingBalance, setOpeningBalance] = useState("0");
  const [openingDate, setOpeningDate] = useState(new Date().toISOString().slice(0, 10));
  const [creditLimit, setCreditLimit] = useState("0");
  const [statementDay, setStatementDay] = useState("1");
  const [dueDay, setDueDay] = useState("15");
  const [paymentAccountId, setPaymentAccountId] = useState("");
  const [banks, setBanks] = useState<FinancialAccount[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => { void db.accounts.where("kind").equals("bank").toArray().then(items => setBanks(items.filter(item => item.isActive))); }, []);

  async function save() {
    setError("");
    try {
      setSaving(true);
      await createFinancialAccount({
        name, institution, kind, openingBalancePaise: rupeesToPaise(openingBalance), openingDate,
        ...(kind === "credit_card" ? {
          creditLimitPaise: rupeesToPaise(creditLimit), statementDay: Number(statementDay), dueDay: Number(dueDay),
          ...(paymentAccountId ? { paymentAccountId } : {})
        } : {})
      });
      await onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create this account.");
    } finally { setSaving(false); }
  }

  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}><div className="modal account-setup-modal" role="dialog" aria-modal="true" aria-labelledby="add-account-title"><div className="modal-header"><div><p className="eyebrow">LOCAL ACCOUNT SETUP</p><h2 id="add-account-title">Add a bank or card</h2></div><button className="icon-button" aria-label="Close add account" onClick={onClose}>×</button></div><label>Account type<select aria-label="Account type" value={kind} onChange={event => setKind(event.target.value as typeof kind)}><option value="bank">Bank account</option><option value="credit_card">Credit card</option></select></label><div className="form-row"><label>Bank / issuer<input aria-label="Bank or issuer" value={institution} onChange={event => setInstitution(event.target.value)} placeholder="e.g. ICICI Bank" /></label><label>Display name<input aria-label="Account display name" value={name} onChange={event => setName(event.target.value)} placeholder="e.g. Salary account" /></label></div><div className="form-row"><label>{kind === "bank" ? "Opening balance" : "Current card outstanding"} (₹)<input aria-label="Opening balance in rupees" inputMode="decimal" value={openingBalance} onChange={event => setOpeningBalance(event.target.value)} /></label><label>Balance as of<input aria-label="Opening balance date" type="date" value={openingDate} onChange={event => setOpeningDate(event.target.value)} /></label></div>{kind === "credit_card" && <><div className="form-row"><label>Credit limit (₹)<input aria-label="Credit limit in rupees" inputMode="decimal" value={creditLimit} onChange={event => setCreditLimit(event.target.value)} /></label><label>Statement closing day<input aria-label="Statement closing day" type="number" min="1" max="31" value={statementDay} onChange={event => setStatementDay(event.target.value)} /></label></div><div className="form-row"><label>Payment due day<input aria-label="Payment due day" type="number" min="1" max="31" value={dueDay} onChange={event => setDueDay(event.target.value)} /></label><label>Repayment bank<select aria-label="Repayment bank" value={paymentAccountId} onChange={event => setPaymentAccountId(event.target.value)}><option value="">Choose later</option>{banks.map(bank => <option key={bank.id} value={bank.id}>{bank.institution} · {bank.name}</option>)}</select></label></div></>}{error && <div className="form-error" role="alert">{error}</div>}<p className="form-hint">Starting values are balanced opening entries. They are not income or expenses. You can change them later in Edit account setup.</p><div className="modal-actions"><button className="secondary-button" onClick={onClose}>Cancel</button><button className="primary-button" disabled={saving || !name.trim() || !institution.trim()} onClick={() => void save()}>{saving ? "Saving…" : "Add account"}</button></div></div></div>;
}
