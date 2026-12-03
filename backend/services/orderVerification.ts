export interface OrderHistoryEvidence {
  status: string;
  payment_status?: string | null;
}

export interface OrderClaimEvidence {
  currentStatus: string;
  currentPaymentStatus: string;
  totalAmount: number;
  claimedEvent: string | null;
  claimedAmount: unknown;
  claimedCurrency: unknown;
  claimedPaymentStatus: string | null;
  statusHistory: OrderHistoryEvidence[];
}

export interface OrderClaimEvaluation {
  historicalEventMatch: boolean | null;
  amountMatches: boolean | null;
  paymentStatusMatches: boolean | null;
}

export function evaluateOrderClaims(evidence: OrderClaimEvidence): OrderClaimEvaluation {
  const historyHasStatus = (status: string) =>
    evidence.statusHistory.some((entry) => entry.status.toUpperCase() === status);
  const historyHasPaymentStatus = (status: string) =>
    evidence.statusHistory.some((entry) => entry.payment_status?.toUpperCase() === status);
  const currentStatus = evidence.currentStatus.toUpperCase();
  const currentPaymentStatus = evidence.currentPaymentStatus.toUpperCase();
  const claimedEvent = evidence.claimedEvent?.trim().toUpperCase() || '';

  let historicalEventMatch: boolean | null = null;
  if (claimedEvent) {
    if (claimedEvent === 'REFUND_COMPLETED' || claimedEvent === 'REFUND_INITIATED') {
      const refundRecorded =
        currentPaymentStatus === 'REFUNDED' || historyHasPaymentStatus('REFUNDED');
      historicalEventMatch =
        refundRecorded ||
        (claimedEvent === 'REFUND_INITIATED' && historyHasStatus('CANCELLED'));
    } else {
      historicalEventMatch =
        currentStatus === claimedEvent || historyHasStatus(claimedEvent);
    }
  }

  let amountMatches: boolean | null = null;
  if (typeof evidence.claimedAmount === 'number' && Number.isFinite(evidence.claimedAmount)) {
    amountMatches =
      Math.round(evidence.claimedAmount * 100) === Math.round(evidence.totalAmount * 100);
  }
  if (typeof evidence.claimedCurrency === 'string' && evidence.claimedCurrency.trim()) {
    const currencyMatches = evidence.claimedCurrency.trim().toUpperCase() === 'USD';
    amountMatches = amountMatches === null ? currencyMatches : amountMatches && currencyMatches;
  }

  const claimedPaymentStatus = evidence.claimedPaymentStatus?.trim().toUpperCase() || '';
  const paymentStatusMatches = claimedPaymentStatus
    ? currentPaymentStatus === claimedPaymentStatus ||
      historyHasPaymentStatus(claimedPaymentStatus)
    : null;

  return { historicalEventMatch, amountMatches, paymentStatusMatches };
}
