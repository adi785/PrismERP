import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle, ArrowDownLeft, ArrowUpRight, Banknote, Check, CheckCircle2,
  ChevronDown, CircleHelp, FileSpreadsheet, Landmark, Link2, Loader2,
  Plus, RefreshCw, Search, ShieldCheck, Upload, X
} from 'lucide-react';
import { bankingService } from './services/bankingService';
import { parseBankStatementCsv, sha256File } from './utils/bankStatementCsv.js';
import { buildMatchSuggestions } from './utils/bankReconciliation.js';
import { downloadCSV } from '../../utils/exportUtils';
import type { BankAccount, BankStatement, BankStatementLine, ParsedBankStatement } from './types';

interface BankingProps { store: any; }

const currency = (value: number) => new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', maximumFractionDigits: 2
}).format(value);

const Banking: React.FC<BankingProps> = ({ store }) => {
  const companyId = store.company?.id;
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [statements, setStatements] = useState<BankStatement[]>([]);
  const [lines, setLines] = useState<BankStatementLine[]>([]);
  const [matchedVoucherIds, setMatchedVoucherIds] = useState<string[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [selectedStatementId, setSelectedStatementId] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showAccountForm, setShowAccountForm] = useState(false);
  const [showImportForm, setShowImportForm] = useState(false);
  const [bankName, setBankName] = useState('');
  const [accountName, setAccountName] = useState('');
  const [accountLast4, setAccountLast4] = useState('');
  const [ledgerId, setLedgerId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [parsed, setParsed] = useState<ParsedBankStatement | null>(null);
  const [fileHash, setFileHash] = useState('');
  const [search, setSearch] = useState('');
  const [manualChoices, setManualChoices] = useState<Record<string, string>>({});
  const fileInput = useRef<HTMLInputElement>(null);

  const selectedAccount = accounts.find(account => account.id === selectedAccountId) || null;
  const selectedStatement = statements.find(statement => statement.id === selectedStatementId) || null;
  const bankLedgers = (store.ledgers || []).filter((ledger: any) =>
    ledger.type === 'Asset' && (String(ledger.group).toLowerCase().includes('bank') || String(ledger.name).toLowerCase().includes('bank'))
  );

  const refreshAccounts = async () => {
    if (!companyId) return;
    const result = await bankingService.getAccounts(companyId);
    setAccounts(result);
    setSelectedAccountId(current => result.some(account => account.id === current) ? current : (result[0]?.id || ''));
  };

  const refreshStatements = async (accountId: string, preferredId?: string) => {
    if (!companyId || !accountId) {
      setStatements([]);
      setSelectedStatementId('');
      setLines([]);
      return;
    }
    const result = await bankingService.getStatements(companyId, accountId);
    setStatements(result);
    setSelectedStatementId(current => {
      const next = preferredId || (result.some(item => item.id === current) ? current : result[0]?.id);
      return next && result.some(item => item.id === next) ? next : '';
    });
  };

  const refreshLines = async (statementId: string) => {
    if (!companyId || !statementId) {
      setLines([]);
      return;
    }
    const [result, matched] = await Promise.all([
      bankingService.getLines(companyId, statementId),
      bankingService.getMatchedVoucherIds(companyId)
    ]);
    setLines(result);
    setMatchedVoucherIds(matched);
  };

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError('');
      try {
        const result = companyId ? await bankingService.getAccounts(companyId) : [];
        if (!active) return;
        setAccounts(result);
        setSelectedAccountId(current => result.some(account => account.id === current) ? current : (result[0]?.id || ''));
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Bank accounts could not be loaded.');
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => { active = false; };
  }, [companyId]);

  useEffect(() => {
    let active = true;
    if (!selectedAccountId || !companyId) {
      setStatements([]);
      setSelectedStatementId('');
      setLines([]);
      return () => { active = false; };
    }
    setLoading(true);
    bankingService.getStatements(companyId, selectedAccountId)
      .then(result => {
        if (!active) return;
        setStatements(result);
        setSelectedStatementId(current => result.some(item => item.id === current) ? current : (result[0]?.id || ''));
      })
      .catch(loadError => { if (active) setError(loadError instanceof Error ? loadError.message : 'Statements could not be loaded.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [companyId, selectedAccountId]);

  useEffect(() => {
    let active = true;
    if (!selectedStatementId || !companyId) {
      setLines([]);
      return () => { active = false; };
    }
    Promise.all([
      bankingService.getLines(companyId, selectedStatementId),
      bankingService.getMatchedVoucherIds(companyId)
    ]).then(([result, matched]) => {
      if (!active) return;
      setLines(result);
      setMatchedVoucherIds(matched);
    }).catch(loadError => {
      if (active) setError(loadError instanceof Error ? loadError.message : 'Statement transactions could not be loaded.');
    });
    return () => { active = false; };
  }, [companyId, selectedStatementId]);

  const candidates = useMemo(() => {
    if (!selectedAccount || !selectedStatement) return [];
    const start = Date.parse(selectedStatement.periodStart + 'T00:00:00Z') - 4 * 86400000;
    const end = Date.parse(selectedStatement.periodEnd + 'T00:00:00Z') + 4 * 86400000;
    return (store.vouchers || []).flatMap((voucher: any) => {
      const date = String(voucher.date || '').slice(0, 10);
      const timestamp = Date.parse(date + 'T00:00:00Z');
      if (!Number.isFinite(timestamp) || timestamp < start || timestamp > end) return [];
      return (voucher.entries || []).filter((entry: any) => entry.ledgerId === selectedAccount.ledgerId).flatMap((entry: any) => {
        const debitCents = Math.round(Number(entry.debit) * 100);
        const creditCents = Math.round(Number(entry.credit) * 100);
        if (debitCents > 0 && creditCents === 0) return [{
          voucherId: voucher.id, number: voucher.number, date, narration: voucher.narration,
          ledgerSide: 'debit', amountCents: debitCents, reference: voucher.number
        }];
        if (creditCents > 0 && debitCents === 0) return [{
          voucherId: voucher.id, number: voucher.number, date, narration: voucher.narration,
          ledgerSide: 'credit', amountCents: creditCents, reference: voucher.number
        }];
        return [];
      });
    });
  }, [store.vouchers, selectedAccount, selectedStatement]);

  const suggestions = useMemo(
    () => buildMatchSuggestions(lines, candidates, matchedVoucherIds, 3),
    [lines, candidates, matchedVoucherIds]
  );

  const filteredLines = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return lines;
    return lines.filter(line =>
      line.description.toLowerCase().includes(term) ||
      line.reference.toLowerCase().includes(term) ||
      line.transactionDate.includes(term)
    );
  }, [lines, search]);

  const matchedCount = lines.filter(line => line.matchStatus === 'matched').length;
  const debitTotal = lines.filter(line => line.direction === 'debit').reduce((sum, line) => sum + line.amount, 0);
  const creditTotal = lines.filter(line => line.direction === 'credit').reduce((sum, line) => sum + line.amount, 0);
  const unmatchedCount = lines.length - matchedCount;

  const resetImport = () => {
    setFile(null);
    setParsed(null);
    setFileHash('');
    if (fileInput.current) fileInput.current.value = '';
  };

  const handleFile = async (selected: File | null) => {
    resetImport();
    setError('');
    if (!selected) return;
    if (selected.size > 5 * 1024 * 1024) {
      setError('CSV files must be 5 MB or smaller.');
      return;
    }
    if (!selected.name.toLowerCase().endsWith('.csv')) {
      setError('Choose a CSV bank statement.');
      return;
    }
    setBusy(true);
    try {
      const [result, hash] = await Promise.all([
        selected.text().then(parseBankStatementCsv),
        sha256File(selected)
      ]);
      setFile(selected);
      setParsed(result);
      setFileHash(hash);
    } catch (fileError) {
      setError(fileError instanceof Error ? fileError.message : 'The CSV file could not be read.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAccount = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!companyId || !ledgerId || !bankName.trim() || !accountName.trim()) return;
    setBusy(true);
    setError('');
    try {
      const created = await bankingService.createAccount({
        companyId,
        ledgerId,
        bankName: bankName.trim(),
        accountName: accountName.trim(),
        accountLast4: accountLast4.replace(/\D/g, '').slice(-4),
        currencyCode: 'INR'
      });
      setAccounts(current => [...current, created]);
      setSelectedAccountId(created.id);
      setShowAccountForm(false);
      setBankName('');
      setAccountName('');
      setAccountLast4('');
      setLedgerId('');
      setNotice('Bank account linked to the existing ledger.');
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Bank account could not be linked.');
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async () => {
    if (!companyId || !selectedAccountId || !file || !parsed || !fileHash) return;
    if (parsed.errors.length > 0) {
      setError('Resolve all invalid rows in the CSV before importing. No rows have been saved.');
      return;
    }
    if (!parsed.periodStart || !parsed.periodEnd || parsed.transactions.length === 0) {
      setError('The statement does not contain valid transactions.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const statement = await bankingService.importStatement({
        companyId,
        bankAccountId: selectedAccountId,
        fileName: file.name.split(/[\\/]/).pop()?.slice(0, 160) || 'bank-statement.csv',
        fileSha256: fileHash,
        periodStart: parsed.periodStart,
        periodEnd: parsed.periodEnd,
        transactions: parsed.transactions
      });
      setShowImportForm(false);
      resetImport();
      await refreshStatements(selectedAccountId, statement.id);
      setNotice('Imported ' + statement.importedRowCount + ' bank transactions.');
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'The bank statement could not be imported.');
    } finally {
      setBusy(false);
    }
  };

  const handleMatch = async (line: BankStatementLine, voucherId: string) => {
    if (!companyId || !voucherId) return;
    setBusy(true);
    setError('');
    try {
      await bankingService.matchLine(companyId, line.id, voucherId);
      await refreshLines(selectedStatementId);
      setNotice('Statement transaction reconciled.');
    } catch (matchError) {
      setError(matchError instanceof Error ? matchError.message : 'The transaction could not be matched.');
    } finally {
      setBusy(false);
    }
  };

  const handleUnmatch = async (line: BankStatementLine) => {
    if (!companyId) return;
    setBusy(true);
    setError('');
    try {
      await bankingService.unmatchLine(companyId, line.id);
      await refreshLines(selectedStatementId);
      setNotice('Reconciliation link removed.');
    } catch (matchError) {
      setError(matchError instanceof Error ? matchError.message : 'The transaction could not be unmatched.');
    } finally {
      setBusy(false);
    }
  };

  if (loading && accounts.length === 0) {
    return <div className="min-h-[420px] flex items-center justify-center text-slate-500"><Loader2 className="animate-spin mr-3" /> Loading banking workspace...</div>;
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-16">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-blue-600 dark:text-blue-400"><Landmark size={16} /> Treasury</div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Bank reconciliation</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Import statements, review suggested matches and reconcile against your bank ledger.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => { setError(''); setShowAccountForm(true); }} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800">
            <Plus size={16} /> Link bank ledger
          </button>
          <button disabled={!selectedAccount} onClick={() => { setError(''); resetImport(); setShowImportForm(true); }} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50">
            <Upload size={16} /> Import statement
          </button>
        </div>
      </div>

      {error && <div role="alert" className="flex items-start gap-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200"><AlertCircle size={18} className="mt-0.5 shrink-0" /><span>{error}</span><button className="ml-auto" aria-label="Dismiss error" onClick={() => setError('')}><X size={16} /></button></div>}
      {notice && <div role="status" className="flex items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200"><CheckCircle2 size={18} /><span>{notice}</span><button className="ml-auto" aria-label="Dismiss notice" onClick={() => setNotice('')}><X size={16} /></button></div>}

      {accounts.length > 0 && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <label htmlFor="bank-account-select" className="text-sm font-semibold text-slate-700 dark:text-slate-200">Bank account</label>
          <select id="bank-account-select" value={selectedAccountId} onChange={event => setSelectedAccountId(event.target.value)} className="w-full max-w-xl rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-white">
            {accounts.map(account => <option key={account.id} value={account.id}>{account.bankName} — {account.accountName}{account.accountLast4 ? ' •••• ' + account.accountLast4 : ''}</option>)}
          </select>
          <button onClick={() => selectedAccountId && refreshStatements(selectedAccountId)} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2.5 text-sm dark:border-slate-700 dark:text-slate-200"><RefreshCw size={15} /> Refresh</button>
        </div>
      )}

      {accounts.length === 0 ? (
        <section className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-300"><Landmark size={24} /></div>
          <h2 className="mt-4 text-lg font-semibold text-slate-900 dark:text-white">Link your first bank ledger</h2>
          <p className="mx-auto mt-2 max-w-lg text-sm text-slate-500 dark:text-slate-400">Choose an existing bank ledger from your chart of accounts. PrismERP will use it to compare imported statement transactions with recorded vouchers.</p>
          {bankLedgers.length === 0 && <p className="mt-3 text-sm text-amber-700 dark:text-amber-300">Create an Asset ledger in the Bank Accounts group first, then return here.</p>}
          <button onClick={() => setShowAccountForm(true)} className="mt-5 inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white"><Plus size={16} /> Link bank ledger</button>
        </section>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <SummaryCard label="Statement transactions" value={String(lines.length)} icon={<FileSpreadsheet size={18} />} />
          <SummaryCard label="Matched" value={String(matchedCount)} accent="green" icon={<CheckCircle2 size={18} />} />
          <SummaryCard label="Awaiting review" value={String(unmatchedCount)} accent="amber" icon={<CircleHelp size={18} />} />
        </div>
      )}

      {accounts.length > 0 && selectedAccount && (
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col gap-3 border-b border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
            <div>
              <h2 className="font-semibold text-slate-900 dark:text-white">Imported statements</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">{selectedAccount.bankName} · Ledger: {store.ledgers.find((item: any) => item.id === selectedAccount.ledgerId)?.name || 'Linked ledger'}</p>
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Statement debits {currency(debitTotal)} · Credits {currency(creditTotal)}</div>
          </div>

          {statements.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">No statements imported for this account yet.</div>
          ) : (
            <div className="flex flex-wrap gap-2 border-b border-slate-200 p-3 dark:border-slate-800">
              {statements.map(statement => (
                <button key={statement.id} onClick={() => setSelectedStatementId(statement.id)} className={'rounded-lg border px-3 py-2 text-left text-xs ' + (selectedStatementId === statement.id ? 'border-blue-500 bg-blue-50 text-blue-800 dark:bg-blue-950/40 dark:text-blue-200' : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800')}>
                  <span className="block font-semibold">{statement.periodStart} to {statement.periodEnd}</span>
                  <span className="mt-1 block text-slate-500">{statement.importedRowCount} transactions · {statement.fileName}</span>
                </button>
              ))}
            </div>
          )}

          {selectedStatement && (
            <>
              <div className="flex flex-col gap-3 border-b border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
                <div>
                  <h3 className="font-semibold text-slate-900 dark:text-white">Statement transactions</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Suggestions require the same amount, opposite bank/ledger direction and a date within three days. Every match needs confirmation.</p>
                </div>
                <div className="relative w-full sm:max-w-xs">
                  <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input aria-label="Search statement transactions" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search narration or reference" className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white" />
                </div>
              </div>
              {lines.length > 0 && (
                <div className="flex justify-end p-3">
                  <button onClick={() => downloadCSV(lines.map(line => ({
                    Date: line.transactionDate,
                    Description: line.description,
                    Reference: line.reference,
                    Direction: line.direction,
                    Amount: line.amount.toFixed(2),
                    Status: line.matchStatus,
                    MatchedVoucher: line.matchedVoucherId || ''
                  })), 'PrismERP_Bank_Reconciliation')} className="text-xs font-semibold text-blue-700 hover:underline dark:text-blue-300">Export reconciliation CSV</button>
                </div>
              )}
              <div className="overflow-x-auto">
                <table className="w-full min-w-[920px] text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-950/60 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-3">Date / reference</th>
                      <th className="px-4 py-3">Description</th>
                      <th className="px-4 py-3 text-right">Bank amount</th>
                      <th className="px-4 py-3">Suggested voucher</th>
                      <th className="px-4 py-3">Status / action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredLines.map(line => {
                      const suggestion = suggestions.get(line.id);
                      const options = suggestion?.candidates || [];
                      const choice = manualChoices[line.id] || (suggestion?.ambiguous ? '' : suggestion?.best?.voucherId || '');
                      const chosen = options.find(option => option.voucherId === choice);
                      return (
                        <tr key={line.id} className="align-top">
                          <td className="whitespace-nowrap px-4 py-4">
                            <div className="font-medium text-slate-900 dark:text-white">{line.transactionDate}</div>
                            <div className="mt-1 text-xs text-slate-500">{line.reference || 'No reference'}</div>
                          </td>
                          <td className="max-w-[260px] px-4 py-4 text-slate-600 dark:text-slate-300">{line.description || '—'}</td>
                          <td className="whitespace-nowrap px-4 py-4 text-right font-mono font-semibold">
                            <span className={line.direction === 'credit' ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-800 dark:text-slate-200'}>
                              {line.direction === 'credit' ? <ArrowDownLeft className="mr-1 inline" size={14} /> : <ArrowUpRight className="mr-1 inline" size={14} />}
                              {currency(line.amount)}
                            </span>
                          </td>
                          <td className="min-w-[240px] px-4 py-4">
                            {line.matchStatus === 'matched' ? (
                              <span className="text-xs text-slate-500">Voucher {line.matchedVoucherId}</span>
                            ) : options.length > 0 ? (
                              <>
                                <select aria-label={'Select voucher for statement row ' + line.rowNumber} value={choice} onChange={event => setManualChoices(current => ({ ...current, [line.id]: event.target.value }))} className="w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white">
                                  <option value="">{suggestion?.ambiguous ? 'Choose one of ' + options.length + ' candidates' : 'Select suggested voucher'}</option>
                                  {options.map(option => <option key={option.voucherId} value={option.voucherId}>{option.number} · {option.date} · {currency(option.amountCents / 100)} · score {option.score}</option>)}
                                </select>
                                {chosen && <p className="mt-1 text-xs text-slate-500">{chosen.narration || 'Voucher'} · {chosen.dateGap} day(s) apart</p>}
                              </>
                            ) : <span className="text-xs text-slate-400">No exact candidate found</span>}
                          </td>
                          <td className="whitespace-nowrap px-4 py-4">
                            {line.matchStatus === 'matched' ? (
                              <div className="flex flex-col items-start gap-2">
                                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300"><CheckCircle2 size={14} /> Matched</span>
                                <button disabled={busy} onClick={() => handleUnmatch(line)} className="text-xs text-slate-500 underline disabled:opacity-50">Remove match</button>
                              </div>
                            ) : (
                              <button disabled={busy || !choice || !chosen} onClick={() => handleMatch(line, choice)} className="rounded-md bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40">Confirm match</button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {filteredLines.length === 0 && <tr><td colSpan={5} className="p-10 text-center text-sm text-slate-500">No transactions match this search.</td></tr>}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}

      {showAccountForm && (
        <Modal title="Link a bank ledger" onClose={() => setShowAccountForm(false)}>
          <form onSubmit={handleCreateAccount} className="space-y-4">
            <Field label="Bank name"><input required maxLength={100} value={bankName} onChange={event => setBankName(event.target.value)} placeholder="e.g. HDFC Bank" className={inputClass} /></Field>
            <Field label="Account label"><input required maxLength={100} value={accountName} onChange={event => setAccountName(event.target.value)} placeholder="e.g. Current account" className={inputClass} /></Field>
            <Field label="Account last four digits (optional)"><input inputMode="numeric" maxLength={4} value={accountLast4} onChange={event => setAccountLast4(event.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="1234" className={inputClass} /></Field>
            <Field label="Existing bank ledger">
              <select required value={ledgerId} onChange={event => setLedgerId(event.target.value)} className={inputClass}>
                <option value="">Select a bank ledger</option>
                {bankLedgers.filter((ledger: any) => !accounts.some(account => account.ledgerId === ledger.id)).map((ledger: any) => <option key={ledger.id} value={ledger.id}>{ledger.name} · {ledger.group}</option>)}
              </select>
              {bankLedgers.length === 0 && <p className="text-xs text-amber-700">Create an Asset ledger in the Bank Accounts group first.</p>}
            </Field>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowAccountForm(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm dark:border-slate-700 dark:text-slate-200">Cancel</button>
              <button disabled={busy || !ledgerId} type="submit" className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Saving...' : 'Link account'}</button>
            </div>
          </form>
        </Modal>
      )}

      {showImportForm && (
        <Modal title="Import bank statement" onClose={() => { setShowImportForm(false); resetImport(); }}>
          <div className="space-y-4">
            <p className="text-sm text-slate-500">Upload a CSV exported from your bank. The original file is parsed in your browser; only normalized transaction rows and a file fingerprint are saved.</p>
            <input ref={fileInput} type="file" accept=".csv,text/csv" onChange={event => handleFile(event.target.files?.[0] || null)} className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-blue-50 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-blue-700 dark:text-slate-300 dark:file:bg-blue-950/50 dark:file:text-blue-200" />
            {busy && <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="animate-spin" size={16} /> Processing statement...</div>}
            {file && parsed && (
              <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white"><FileSpreadsheet size={16} /> {file.name}</div>
                <p className="mt-1 text-xs text-slate-500">{parsed.transactions.length} valid transactions · {parsed.periodStart} to {parsed.periodEnd}</p>
                {parsed.errors.length > 0 && <div role="alert" className="mt-3 rounded-md bg-rose-50 p-3 text-xs text-rose-700 dark:bg-rose-950/30 dark:text-rose-200"><strong>{parsed.errors.length} invalid row(s).</strong> No import is allowed until every row is valid. {parsed.errors.slice(0, 5).map(row => 'Row ' + row.rowNumber + ': ' + row.message).join(' · ')}</div>}
                {parsed.transactions.length > 0 && <div className="mt-3 overflow-x-auto"><table className="w-full text-xs"><thead><tr className="text-left text-slate-500"><th className="py-2">Date</th><th>Description</th><th className="text-right">Amount</th><th>Direction</th></tr></thead><tbody>{parsed.transactions.slice(0, 5).map(row => <tr key={row.rowNumber} className="border-t border-slate-100 dark:border-slate-800"><td className="py-2">{row.transactionDate}</td><td>{row.description || '—'}</td><td className="text-right font-mono">{currency(row.amountCents / 100)}</td><td className="pl-3 capitalize">{row.direction}</td></tr>)}</tbody></table></div>}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => { setShowImportForm(false); resetImport(); }} className="rounded-lg border border-slate-300 px-4 py-2 text-sm dark:border-slate-700 dark:text-slate-200">Cancel</button>
              <button disabled={busy || !file || !parsed || parsed.errors.length > 0 || parsed.transactions.length === 0} onClick={handleImport} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Importing...' : 'Import ' + (parsed?.transactions.length || 0) + ' transactions'}</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};

const inputClass = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none ring-blue-500 focus:ring-2 dark:border-slate-700 dark:bg-slate-950 dark:text-white';

const SummaryCard: React.FC<{ label: string; value: string; accent?: 'green' | 'amber'; icon: React.ReactNode }> = ({ label, value, accent, icon }) => (
  <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
    <div className="flex items-center justify-between text-slate-500"><span className="text-xs font-medium">{label}</span><span className={accent === 'green' ? 'text-emerald-600' : accent === 'amber' ? 'text-amber-600' : 'text-blue-600'}>{icon}</span></div>
    <div className="mt-2 text-2xl font-semibold text-slate-900 dark:text-white">{value}</div>
  </div>
);

const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <label className="block space-y-1.5"><span className="text-sm font-medium text-slate-700 dark:text-slate-200">{label}</span>{children}</label>
);

const Modal: React.FC<{ title: string; onClose: () => void; children: React.ReactNode }> = ({ title, onClose, children }) => (
  <div role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }} className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/60 p-4">
    <section role="dialog" aria-modal="true" aria-labelledby="banking-modal-title" className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-700 dark:bg-slate-900">
      <div className="mb-4 flex items-center justify-between"><h2 id="banking-modal-title" className="text-lg font-semibold text-slate-900 dark:text-white">{title}</h2><button onClick={onClose} aria-label="Close dialog" className="rounded-md p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"><X size={18} /></button></div>
      {children}
    </section>
  </div>
);

export default Banking;
