import { api } from '../../../services/api';
import { supabase, isSupabaseConfigured } from '../../../services/supabase';
import type { BankAccount, BankStatement, BankStatementLine, ParsedBankTransaction } from '../types';

const localKey = (companyId: string, resource: string) => 'prism_local_banking_' + companyId + '_' + resource;
const makeId = () => globalThis.crypto?.randomUUID?.() || ('local-' + Date.now() + '-' + Math.random().toString(16).slice(2));

function readLocal<T>(companyId: string, resource: string): T[] {
  try {
    const raw = localStorage.getItem(localKey(companyId, resource));
    return raw ? JSON.parse(raw) as T[] : [];
  } catch {
    return [];
  }
}

function writeLocal<T>(companyId: string, resource: string, values: T[]) {
  localStorage.setItem(localKey(companyId, resource), JSON.stringify(values));
}

function mapAccount(row: any): BankAccount {
  return {
    id: row.id,
    companyId: row.company_id,
    ledgerId: row.ledger_id,
    bankName: row.bank_name,
    accountName: row.account_name,
    accountLast4: row.account_last4 || '',
    currencyCode: row.currency_code || 'INR',
    createdAt: row.created_at
  };
}

function mapStatement(row: any): BankStatement {
  return {
    id: row.id,
    companyId: row.company_id,
    bankAccountId: row.bank_account_id,
    fileName: row.file_name,
    fileSha256: row.file_sha256,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    importedRowCount: Number(row.imported_row_count),
    importedAt: row.imported_at
  };
}

function mapLine(row: any): BankStatementLine {
  return {
    id: row.id,
    companyId: row.company_id,
    statementId: row.statement_id,
    transactionDate: row.transaction_date,
    description: row.description || '',
    reference: row.reference || '',
    amount: Number(row.amount),
    direction: row.direction,
    rowNumber: Number(row.row_number),
    matchStatus: row.match_status,
    matchedVoucherId: row.matched_voucher_id || null,
    matchedAt: row.matched_at || null
  };
}

function isLocalMode() {
  return api.isUsingLocalStorageFallback();
}

function requireBackend() {
  if (!supabase || !isSupabaseConfigured) {
    throw new Error('Bank Intelligence requires a configured Supabase project. Local demo mode is available only when enabled for this build.');
  }
  return supabase;
}

function explainDatabaseError(error: any): never {
  if (error?.code === '42P01' || error?.code === 'PGRST205' || error?.code === '42883' || error?.code === 'PGRST202') {
    throw new Error('Bank Intelligence database setup is missing. Apply backend/supabase/migrations/20261204000100_banking_reconciliation.sql, then reload this module.');
  }
  if (error?.code === '23505') throw new Error('This statement file has already been imported for the selected bank account.');
  throw new Error(error?.message || 'The banking operation could not be completed.');
}

export const bankingService = {
  async getAccounts(companyId: string): Promise<BankAccount[]> {
    if (isLocalMode()) return readLocal<BankAccount>(companyId, 'accounts');
    const client = requireBackend();
    const { data, error } = await client.from('bank_accounts').select('*').eq('company_id', companyId).order('bank_name');
    if (error) explainDatabaseError(error);
    return (data || []).map(mapAccount);
  },

  async createAccount(input: Omit<BankAccount, 'id' | 'companyId' | 'createdAt'> & { companyId: string }): Promise<BankAccount> {
    if (isLocalMode()) {
      const accounts = readLocal<BankAccount>(input.companyId, 'accounts');
      if (accounts.some(account => account.ledgerId === input.ledgerId)) {
        throw new Error('This ledger is already linked to a bank account.');
      }
      const saved: BankAccount = { ...input, id: makeId(), createdAt: new Date().toISOString() };
      writeLocal(input.companyId, 'accounts', [...accounts, saved]);
      return saved;
    }
    const client = requireBackend();
    const { data, error } = await client.from('bank_accounts').insert({
      company_id: input.companyId,
      ledger_id: input.ledgerId,
      bank_name: input.bankName,
      account_name: input.accountName,
      account_last4: input.accountLast4,
      currency_code: input.currencyCode
    }).select('*').single();
    if (error) explainDatabaseError(error);
    return mapAccount(data);
  },

  async getStatements(companyId: string, accountId: string): Promise<BankStatement[]> {
    if (isLocalMode()) {
      return readLocal<BankStatement>(companyId, 'statements')
        .filter(statement => statement.bankAccountId === accountId)
        .sort((a, b) => b.periodEnd.localeCompare(a.periodEnd));
    }
    const client = requireBackend();
    const { data, error } = await client.from('bank_statements').select('*')
      .eq('company_id', companyId).eq('bank_account_id', accountId)
      .order('period_end', { ascending: false }).order('imported_at', { ascending: false });
    if (error) explainDatabaseError(error);
    return (data || []).map(mapStatement);
  },

  async getLines(companyId: string, statementId: string): Promise<BankStatementLine[]> {
    if (isLocalMode()) {
      return readLocal<BankStatementLine>(companyId, 'lines')
        .filter(line => line.statementId === statementId)
        .sort((a, b) => a.transactionDate.localeCompare(b.transactionDate) || a.rowNumber - b.rowNumber);
    }
    const client = requireBackend();
    const { data, error } = await client.from('bank_statement_lines').select('*')
      .eq('company_id', companyId).eq('statement_id', statementId)
      .order('transaction_date').order('row_number');
    if (error) explainDatabaseError(error);
    return (data || []).map(mapLine);
  },

  async getMatchedVoucherIds(companyId: string): Promise<string[]> {
    if (isLocalMode()) {
      return readLocal<BankStatementLine>(companyId, 'lines')
        .map(line => line.matchedVoucherId).filter((id): id is string => Boolean(id));
    }
    const client = requireBackend();
    const { data, error } = await client.from('bank_statement_lines').select('matched_voucher_id')
      .eq('company_id', companyId).not('matched_voucher_id', 'is', null);
    if (error) explainDatabaseError(error);
    return (data || []).map(row => row.matched_voucher_id).filter(Boolean);
  },

  async importStatement(input: {
    companyId: string;
    bankAccountId: string;
    fileName: string;
    fileSha256: string;
    periodStart: string;
    periodEnd: string;
    transactions: ParsedBankTransaction[];
  }): Promise<BankStatement> {
    if (isLocalMode()) {
      const statements = readLocal<BankStatement>(input.companyId, 'statements');
      if (statements.some(item => item.bankAccountId === input.bankAccountId && item.fileSha256 === input.fileSha256)) {
        throw new Error('This statement file has already been imported for this bank account.');
      }
      const id = makeId();
      const statement: BankStatement = {
        id,
        companyId: input.companyId,
        bankAccountId: input.bankAccountId,
        fileName: input.fileName,
        fileSha256: input.fileSha256,
        periodStart: input.periodStart,
        periodEnd: input.periodEnd,
        importedRowCount: input.transactions.length,
        importedAt: new Date().toISOString()
      };
      const lines = readLocal<BankStatementLine>(input.companyId, 'lines');
      const newLines = input.transactions.map(item => ({
        id: makeId(),
        companyId: input.companyId,
        statementId: id,
        transactionDate: item.transactionDate,
        description: item.description,
        reference: item.reference,
        amount: item.amountCents / 100,
        direction: item.direction,
        rowNumber: item.rowNumber,
        matchStatus: 'unmatched' as const,
        matchedVoucherId: null,
        matchedAt: null
      }));
      writeLocal(input.companyId, 'statements', [...statements, statement]);
      writeLocal(input.companyId, 'lines', [...lines, ...newLines]);
      return statement;
    }

    const client = requireBackend();
    const payload = input.transactions.map(item => ({
      transaction_date: item.transactionDate,
      description: item.description,
      reference: item.reference,
      amount: (item.amountCents / 100).toFixed(2),
      direction: item.direction,
      row_number: item.rowNumber
    }));
    const { data, error } = await client.rpc('import_bank_statement', {
      p_company_id: input.companyId,
      p_bank_account_id: input.bankAccountId,
      p_file_name: input.fileName,
      p_file_sha256: input.fileSha256,
      p_period_start: input.periodStart,
      p_period_end: input.periodEnd,
      p_rows: payload
    });
    if (error) explainDatabaseError(error);
    const row = data?.statement || data;
    return mapStatement(row);
  },

  async matchLine(companyId: string, lineId: string, voucherId: string): Promise<void> {
    if (isLocalMode()) {
      const lines = readLocal<BankStatementLine>(companyId, 'lines');
      if (lines.some(line => line.matchedVoucherId === voucherId)) {
        throw new Error('This voucher has already been reconciled against another statement line.');
      }
      const index = lines.findIndex(line => line.id === lineId && line.companyId === companyId);
      if (index < 0) throw new Error('Statement transaction was not found.');
      lines[index] = { ...lines[index], matchStatus: 'matched', matchedVoucherId: voucherId, matchedAt: new Date().toISOString() };
      writeLocal(companyId, 'lines', lines);
      return;
    }
    const client = requireBackend();
    const { error } = await client.rpc('match_bank_statement_line', {
      p_line_id: lineId,
      p_voucher_id: voucherId
    });
    if (error) explainDatabaseError(error);
  },

  async unmatchLine(companyId: string, lineId: string): Promise<void> {
    if (isLocalMode()) {
      const lines = readLocal<BankStatementLine>(companyId, 'lines');
      const index = lines.findIndex(line => line.id === lineId && line.companyId === companyId);
      if (index < 0) throw new Error('Statement transaction was not found.');
      lines[index] = { ...lines[index], matchStatus: 'unmatched', matchedVoucherId: null, matchedAt: null };
      writeLocal(companyId, 'lines', lines);
      return;
    }
    const client = requireBackend();
    const { error } = await client.from('bank_statement_lines').update({
      match_status: 'unmatched',
      matched_voucher_id: null,
      matched_at: null,
      matched_by: null
    }).eq('id', lineId).eq('company_id', companyId);
    if (error) explainDatabaseError(error);
  }
};
