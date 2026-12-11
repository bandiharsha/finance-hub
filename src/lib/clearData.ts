import type { FinanceDatabase } from "../db";

/** Clears ledger/import activity atomically while preserving account and category setup. */
export async function clearAllFinanceActivity(database: FinanceDatabase, today = new Date().toISOString().slice(0, 10)) {
  await database.transaction("rw", [
    database.accounts,
    database.transactions,
    database.postings,
    database.cardProfiles,
    database.checkpoints,
    database.statementImports,
    database.statementRows,
    database.investments,
    database.investmentEvents
  ], async () => {
      const accounts = await database.accounts.toArray();
      await database.transactions.clear();
      await database.postings.clear();
      await database.cardProfiles.clear();
      await database.checkpoints.clear();
      await database.statementImports.clear();
      await database.statementRows.clear();
      await database.investmentEvents.clear();
      await database.investments.clear();
      await database.accounts.bulkPut(accounts.map(account => ({ ...account, openingBalancePaise: 0, openingDate: today })));
    });
}
