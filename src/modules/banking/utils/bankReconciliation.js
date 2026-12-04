function toPaise(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) return null;
  return Math.round((amount + Number.EPSILON) * 100);
}

function daysBetween(first, second) {
  const a = Date.parse(String(first).slice(0, 10) + 'T00:00:00Z');
  const b = Date.parse(String(second).slice(0, 10) + 'T00:00:00Z');
  if (!Number.isFinite(a) || !Number.isFinite(b)) return Infinity;
  return Math.abs(Math.round((a - b) / 86400000));
}

function normalizeReference(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Produce explainable, non-posting match suggestions.
 * A bank credit increases an asset ledger and therefore matches a voucher debit.
 * A bank debit decreases an asset ledger and therefore matches a voucher credit.
 */
export function buildMatchSuggestions(lines, candidates, alreadyMatchedVoucherIds = [], dateToleranceDays = 3) {
  const used = new Set(alreadyMatchedVoucherIds);
  const output = new Map();

  for (const line of lines) {
    if (line.matchStatus === 'matched' || line.matchedVoucherId) {
      output.set(line.id, { best: null, candidates: [], ambiguous: false });
      continue;
    }

    const expectedLedgerSide = line.direction === 'credit' ? 'debit' : 'credit';
    const amountCents = line.amountCents ?? toPaise(line.amount);
    const reference = normalizeReference(line.reference);
    const ranked = candidates
      .filter(candidate => !used.has(candidate.voucherId))
      .filter(candidate => candidate.ledgerSide === expectedLedgerSide)
      .filter(candidate => candidate.amountCents === amountCents)
      .map(candidate => {
        const dateGap = daysBetween(line.transactionDate, candidate.date);
        if (dateGap > dateToleranceDays) return null;
        const candidateReference = normalizeReference(candidate.reference || candidate.number);
        let score = dateGap === 0 ? 30 : dateGap === 1 ? 20 : 10;
        const referenceMatch = reference.length > 0 && candidateReference.length > 0 && reference === candidateReference;
        if (referenceMatch) score += 50;
        return { ...candidate, score, dateGap, referenceMatch };
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score || a.dateGap - b.dateGap || String(a.date).localeCompare(String(b.date)));

    const ambiguous = ranked.length > 1 && ranked[0].score === ranked[1].score && ranked[0].dateGap === ranked[1].dateGap;
    output.set(line.id, { best: ranked[0] || null, candidates: ranked, ambiguous });
  }
  return output;
}
