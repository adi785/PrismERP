const MAX_ROWS = 10000;

function detectDelimiter(line) {
  const choices = [',', ';', '\t'];
  let best = ',';
  let bestCount = -1;
  for (const delimiter of choices) {
    const count = line.split(delimiter).length - 1;
    if (count > bestCount) {
      best = delimiter;
      bestCount = count;
    }
  }
  return best;
}

function parseCsvRecords(input) {
  const text = String(input || '').replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const delimiter = detectDelimiter(firstLine);
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === delimiter && !quoted) {
      row.push(field);
      field = '';
    } else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      row.push(field);
      if (row.some(value => String(value).trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }

  if (quoted) throw new Error('The CSV contains an unterminated quoted field.');
  row.push(field);
  if (row.some(value => String(value).trim() !== '')) rows.push(row);
  return rows;
}

function normalizeHeader(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function findColumn(headers, aliases) {
  const normalized = headers.map(normalizeHeader);
  for (const alias of aliases) {
    const index = normalized.indexOf(normalizeHeader(alias));
    if (index >= 0) return index;
  }
  return -1;
}

function parseDate(value) {
  const input = String(value || '').trim();
  let match = input.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (match) {
    return makeIsoDate(Number(match[1]), Number(match[2]), Number(match[3]));
  }

  match = input.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (match) {
    return makeIsoDate(Number(match[3]), Number(match[2]), Number(match[1]));
  }

  match = input.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})$/);
  if (match) {
    const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const month = months.indexOf(match[2].slice(0, 3).toLowerCase()) + 1;
    return month ? makeIsoDate(Number(match[3]), month, Number(match[1])) : null;
  }
  return null;
}

function makeIsoDate(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

function parseMoney(value) {
  const original = String(value || '').trim();
  if (!original) return { cents: 0, sign: 0 };
  const isParenthesized = /^\(.*\)$/.test(original);
  const compact = original
    .replace(/[₹$€£,\s]/g, '')
    .replace(/^\((.*)\)$/, '$1')
    .replace(/(CR|DR)$/i, '');
  const numeric = Number(compact);
  if (!Number.isFinite(numeric)) throw new Error('Amount is not a valid number.');
  const negative = isParenthesized || numeric < 0 || /^-/.test(compact);
  const cents = Math.round((Math.abs(numeric) + Number.EPSILON) * 100);
  return { cents, sign: negative ? -1 : numeric > 0 ? 1 : 0 };
}

function directionFromType(value) {
  const type = normalizeHeader(value);
  if (['dr', 'debit', 'withdrawal', 'withdraw', 'payment', 'out'].includes(type)) return 'debit';
  if (['cr', 'credit', 'deposit', 'receipt', 'in'].includes(type)) return 'credit';
  return null;
}

/** @returns {import('../types').ParsedBankStatement} */
export function parseBankStatementCsv(input) {
  const records = parseCsvRecords(input);
  if (records.length < 2) throw new Error('The CSV must contain a header and at least one transaction row.');

  const headers = records[0].map(value => String(value).trim());
  const dateIndex = findColumn(headers, ['Date', 'Transaction Date', 'Txn Date', 'Value Date', 'Posting Date']);
  const descriptionIndex = findColumn(headers, ['Description', 'Narration', 'Particulars', 'Remarks', 'Details', 'Transaction Details']);
  const referenceIndex = findColumn(headers, ['Reference', 'Reference No', 'Ref No', 'Cheque No', 'Cheque Number', 'UTR', 'UTR No', 'Transaction ID', 'Chq Ref No']);
  const debitIndex = findColumn(headers, ['Debit', 'Withdrawal', 'Withdrawals', 'Withdrawal Amount', 'Debit Amount', 'Dr']);
  const creditIndex = findColumn(headers, ['Credit', 'Deposit', 'Deposits', 'Deposit Amount', 'Credit Amount', 'Cr']);
  const amountIndex = findColumn(headers, ['Amount', 'Transaction Amount', 'Txn Amount', 'Amount INR']);
  const typeIndex = findColumn(headers, ['Type', 'Dr Cr', 'Debit Credit', 'Transaction Type', 'Cr Dr']);

  if (dateIndex < 0) throw new Error('A transaction date column is required.');
  if (debitIndex < 0 && creditIndex < 0 && amountIndex < 0) {
    throw new Error('Add Debit/Credit columns or an Amount column with a Dr/Cr type.');
  }
  if (debitIndex < 0 && creditIndex < 0 && typeIndex < 0) {
    throw new Error('An Amount-only CSV must include a Type column containing Debit or Credit.');
  }

  const transactions = [];
  const errors = [];
  for (let index = 1; index < records.length; index += 1) {
    const values = records[index];
    const rowNumber = index + 1;
    if (values.every(value => String(value || '').trim() === '')) continue;

    try {
      const transactionDate = parseDate(values[dateIndex]);
      if (!transactionDate) throw new Error('Date must use YYYY-MM-DD, DD/MM/YYYY or DD-MM-YYYY format.');

      let debitCents = 0;
      let creditCents = 0;
      if (debitIndex >= 0 || creditIndex >= 0) {
        debitCents = debitIndex >= 0 ? parseMoney(values[debitIndex]).cents : 0;
        creditCents = creditIndex >= 0 ? parseMoney(values[creditIndex]).cents : 0;
        if (debitCents > 0 && creditCents > 0) throw new Error('A transaction cannot be both a debit and a credit.');
      } else {
        const parsedAmount = parseMoney(values[amountIndex]);
        const typeDirection = directionFromType(values[typeIndex]);
        const direction = typeDirection || (parsedAmount.sign < 0 ? 'debit' : parsedAmount.sign > 0 ? 'credit' : null);
        if (!direction) throw new Error('Transaction direction is missing; provide a Dr/Cr type.');
        if (direction === 'debit') debitCents = parsedAmount.cents;
        else creditCents = parsedAmount.cents;
      }

      if (debitCents === 0 && creditCents === 0) throw new Error('Transaction amount must be greater than zero.');
      transactions.push({
        transactionDate,
        description: descriptionIndex >= 0 ? String(values[descriptionIndex] || '').trim().slice(0, 500) : '',
        reference: referenceIndex >= 0 ? String(values[referenceIndex] || '').trim().slice(0, 200) : '',
        amountCents: debitCents || creditCents,
        direction: debitCents > 0 ? 'debit' : 'credit',
        rowNumber
      });
    } catch (error) {
      errors.push({ rowNumber, message: error instanceof Error ? error.message : 'Invalid transaction row.' });
    }

    if (transactions.length + errors.length > MAX_ROWS) {
      throw new Error('The statement exceeds the 10,000-row import limit.');
    }
  }

  if (transactions.length === 0 && errors.length === 0) throw new Error('No transaction rows were found.');
  const dates = transactions.map(item => item.transactionDate).sort();
  return {
    transactions,
    errors,
    periodStart: dates[0] || null,
    periodEnd: dates[dates.length - 1] || null
  };
}

export async function sha256File(file) {
  if (!globalThis.crypto || !globalThis.crypto.subtle) {
    throw new Error('Secure file fingerprinting is unavailable. Open PrismERP over HTTPS and try again.');
  }
  const digest = await globalThis.crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest)).map(value => value.toString(16).padStart(2, '0')).join('');
}
