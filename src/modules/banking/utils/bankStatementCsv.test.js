import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBankStatementCsv } from './bankStatementCsv.js';

test('parses debit and credit columns with quoted commas', () => {
  const csv = 'Date,Narration,Ref No,Withdrawal,Deposit\n04/12/2026,"UPI, OFFICE SUPPLIES",UTR123,1250.50,\n05/12/2026,Customer receipt,UTR124,,2500';
  const result = parseBankStatementCsv(csv);
  assert.equal(result.errors.length, 0);
  assert.equal(result.transactions.length, 2);
  assert.equal(result.transactions[0].description, 'UPI, OFFICE SUPPLIES');
  assert.equal(result.transactions[0].amountCents, 125050);
  assert.equal(result.transactions[0].direction, 'debit');
  assert.equal(result.transactions[1].direction, 'credit');
  assert.equal(result.periodStart, '2026-12-04');
  assert.equal(result.periodEnd, '2026-12-05');
});

test('parses amount plus Dr/Cr type and negative amount direction', () => {
  const csv = 'Txn Date,Details,Amount,Type\n2026-12-01,Vendor payment,1200,DR\n02-12-2026,Customer receipt,2500,CR';
  const result = parseBankStatementCsv(csv);
  assert.equal(result.errors.length, 0);
  assert.equal(result.transactions[0].direction, 'debit');
  assert.equal(result.transactions[1].direction, 'credit');
});

test('reports malformed rows rather than silently dropping transactions', () => {
  const csv = 'Date,Description,Debit,Credit\n31/02/2026,Invalid date,100,\n01/12/2026,Valid receipt,,50';
  const result = parseBankStatementCsv(csv);
  assert.equal(result.transactions.length, 1);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].rowNumber, 2);
});

test('rejects rows with both debit and credit amounts', () => {
  const csv = 'Date,Description,Debit,Credit\n01/12/2026,Invalid,100,200';
  const result = parseBankStatementCsv(csv);
  assert.equal(result.transactions.length, 0);
  assert.match(result.errors[0].message, /both a debit and a credit/);
});

test('requires direction when the CSV only contains an unsigned amount', () => {
  assert.throws(() => parseBankStatementCsv('Date,Description,Amount\n01/12/2026,Payment,100'), /Type column/);
});

test('supports semicolon-delimited bank exports', () => {
  const csv = 'Date;Narration;Debit;Credit\n01/12/2026;Office;250;\n02/12/2026;Sale;;500';
  const result = parseBankStatementCsv(csv);
  assert.equal(result.errors.length, 0);
  assert.equal(result.transactions.length, 2);
});
