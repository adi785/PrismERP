import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMatchSuggestions } from './bankReconciliation.js';

const candidate = {
  voucherId: 'voucher-1',
  number: 'UTR123',
  date: '2026-12-04',
  narration: 'Customer receipt',
  ledgerSide: 'debit',
  amountCents: 250000,
  reference: 'UTR123'
};

test('bank credits match debit entries on the bank ledger', () => {
  const result = buildMatchSuggestions([
    { id: 'line-1', transactionDate: '2026-12-04', direction: 'credit', amountCents: 250000, reference: 'UTR123' }
  ], [candidate]);
  assert.equal(result.get('line-1').best.voucherId, 'voucher-1');
  assert.equal(result.get('line-1').best.referenceMatch, true);
});

test('bank debits match credit entries on the bank ledger', () => {
  const result = buildMatchSuggestions([
    { id: 'line-1', transactionDate: '2026-12-04', direction: 'debit', amountCents: 250000 }
  ], [{ ...candidate, ledgerSide: 'credit' }]);
  assert.equal(result.get('line-1').best.voucherId, 'voucher-1');
});

test('does not suggest amount mismatches or entries outside the date window', () => {
  const result = buildMatchSuggestions([
    { id: 'amount', transactionDate: '2026-12-04', direction: 'credit', amountCents: 250001 },
    { id: 'date', transactionDate: '2026-12-12', direction: 'credit', amountCents: 250000 }
  ], [candidate]);
  assert.equal(result.get('amount').best, null);
  assert.equal(result.get('date').best, null);
});

test('never suggests a voucher already reconciled elsewhere', () => {
  const result = buildMatchSuggestions([
    { id: 'line-1', transactionDate: '2026-12-04', direction: 'credit', amountCents: 250000 }
  ], [candidate], ['voucher-1']);
  assert.equal(result.get('line-1').best, null);
});

test('flags equally ranked candidates for accountant selection', () => {
  const result = buildMatchSuggestions([
    { id: 'line-1', transactionDate: '2026-12-04', direction: 'credit', amountCents: 250000 }
  ], [candidate, { ...candidate, voucherId: 'voucher-2', number: 'ALT' }]);
  assert.equal(result.get('line-1').ambiguous, true);
  assert.equal(result.get('line-1').candidates.length, 2);
});

test('does not offer suggestions for already matched statement lines', () => {
  const result = buildMatchSuggestions([
    { id: 'line-1', matchStatus: 'matched', matchedVoucherId: 'voucher-1', transactionDate: '2026-12-04', direction: 'credit', amountCents: 250000 }
  ], [candidate]);
  assert.equal(result.get('line-1').best, null);
});
