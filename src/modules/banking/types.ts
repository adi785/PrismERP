export type BankDirection = 'debit' | 'credit';
export type BankMatchStatus = 'unmatched' | 'matched';

export interface BankAccount {
  id: string;
  companyId: string;
  ledgerId: string;
  bankName: string;
  accountName: string;
  accountLast4: string;
  currencyCode: string;
  createdAt: string;
}

export interface BankStatement {
  id: string;
  companyId: string;
  bankAccountId: string;
  fileName: string;
  fileSha256: string;
  periodStart: string;
  periodEnd: string;
  importedRowCount: number;
  importedAt: string;
}

export interface BankStatementLine {
  id: string;
  companyId: string;
  statementId: string;
  transactionDate: string;
  description: string;
  reference: string;
  amount: number;
  direction: BankDirection;
  rowNumber: number;
  matchStatus: BankMatchStatus;
  matchedVoucherId: string | null;
  matchedAt: string | null;
}

export interface ParsedBankTransaction {
  transactionDate: string;
  description: string;
  reference: string;
  amountCents: number;
  direction: BankDirection;
  rowNumber: number;
}

export interface ParsedBankStatement {
  transactions: ParsedBankTransaction[];
  errors: Array<{ rowNumber: number; message: string }>;
  periodStart: string | null;
  periodEnd: string | null;
}
