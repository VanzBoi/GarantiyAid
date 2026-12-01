import type { ClaimRecord, CurrentClaim, SimulatedPayout, WalletOverview } from './api';

type Translate = (en: string, bs: string) => string;
type AnyClaim = ClaimRecord | CurrentClaim;

/** Shown on every payout screen and receipt: the payout is a simulation and no money moves. */
export const PAYOUT_SIMULATION_LABEL = { en: 'Simulation · No real funds transferred', bs: 'Simulation · Walay tinuod nga kuwarta nga gibalhin' };

export type PayoutState = 'awaiting_approval' | 'processing' | 'completed' | 'failed';

/** The saved payout status from the server, as the beneficiary reads it. */
export function payoutState(payout: Pick<SimulatedPayout, 'status'>): PayoutState {
  const status = payout.status.toUpperCase();
  if (status === 'COMPLETED') return 'completed';
  if (status === 'FAILED') return 'failed';
  if (status === 'PROCESSING') return 'processing';
  return 'awaiting_approval';
}

export function payoutStateLabel(state: PayoutState, t: Translate) {
  return {
    awaiting_approval: t('Awaiting DSWD approval', 'Naghulat sa pag-apruba sa DSWD'),
    processing: t('Processing', 'Gi-proseso'),
    completed: t('Completed (simulated)', 'Kompleto (simulated)'),
    failed: t('Failed', 'Napakyas'),
  }[state];
}

export const payoutStateTone = (state: PayoutState) =>
  state === 'completed' ? 'success' as const : state === 'failed' ? 'error' as const : 'warning' as const;

/** An existing GCash number: 11 digits starting with 09, the format the server accepts. */
export function isGcashNumber(value: string) {
  return /^09\d{9}$/.test(value);
}

/** Only the last four digits are shown, the way the server stores them. */
export function maskGcashNumber(value: string) {
  return `09•• ••• ${value.slice(-4)}`;
}

/** Digits typed or pasted as +63 9…, 63 9… or 9… become 09…. */
export function normalizeGcashInput(value: string) {
  const digits = value.replace(/\D/g, '');
  if (digits.startsWith('63')) return `0${digits.slice(2)}`.slice(0, 11);
  if (digits.startsWith('9')) return `0${digits}`.slice(0, 11);
  return digits.slice(0, 11);
}

export type AssistanceNextAction =
  | { kind: 'qr-pass' }
  | { kind: 'wait-credit' }
  | { kind: 'request-payout'; claimId: string }
  | { kind: 'payout-status'; claimId: string }
  | { kind: 'payout-receipt'; claimId: string }
  | { kind: 'payout-failed'; claimId: string }
  | { kind: 'none' };

export type AssistanceSummary = {
  claim: AnyClaim | null;
  program: string | null;
  approvedAmount: number | null;
  /** Balance not yet reserved for a payout; null when the server keeps no wallet for this person yet. */
  available: number | null;
  payout: SimulatedPayout | null;
  next: AssistanceNextAction;
  /** False on servers without simulated payouts; the screen then offers none. */
  payoutsSupported: boolean;
};

const credited = (overview: WalletOverview, claimId: string) => overview.transactions.some(
  (entry) => entry.claimId === claimId && entry.type === 'benefit_credit' && entry.status === 'completed');

/**
 * The aid the beneficiary should look at first and what to do next. In order:
 * a payout waiting for DSWD, a posted credit that can be paid out, the next claim to verify with the QR pass,
 * a failed payout, then the latest completed payout.
 */
export function assistanceSummary(overview: WalletOverview | null | undefined): AssistanceSummary {
  const empty: AssistanceSummary = { claim: null, program: null, approvedAmount: null, available: null, payout: null, next: { kind: 'none' }, payoutsSupported: false };
  if (!overview) return empty;
  const wallet = overview.wallet;
  const payoutsSupported = !!wallet && typeof wallet.availableBalance === 'number';
  const available = wallet ? wallet.availableBalance ?? wallet.balance : null;
  const records: AnyClaim[] = [...(overview.currentClaim ? [overview.currentClaim] : []), ...overview.claims.filter((claim) => claim.id !== overview.currentClaim?.id)];
  const summary = (claim: AnyClaim | null, next: AssistanceNextAction): AssistanceSummary => ({
    claim, program: claim?.program.name ?? null, approvedAmount: claim?.amount ?? null, available,
    payout: claim?.payout ?? null, next, payoutsSupported,
  });
  const withId = records.filter((claim): claim is AnyClaim & { id: string } => !!claim.id);
  const pending = withId.find((claim) => claim.payout && ['awaiting_approval', 'processing'].includes(payoutState(claim.payout)));
  if (pending) return summary(pending, { kind: 'payout-status', claimId: pending.id });
  if (payoutsSupported) {
    const payable = withId.find((claim) => !claim.payout && claim.status === 'claimed' && !claim.needsReview
      && claim.deliveryMode !== 'physical_goods' && credited(overview, claim.id));
    if (payable && (available ?? 0) >= payable.amount) return summary(payable, { kind: 'request-payout', claimId: payable.id });
  }
  const upcoming = overview.currentClaim;
  if (upcoming && ['not_claimed', 'pending'].includes(upcoming.status)) return summary(upcoming, { kind: 'qr-pass' });
  if (upcoming && upcoming.status === 'verified' && upcoming.deliveryMode !== 'physical_goods') return summary(upcoming, { kind: 'wait-credit' });
  const failed = withId.find((claim) => claim.payout && payoutState(claim.payout) === 'failed');
  if (failed) return summary(failed, { kind: 'payout-failed', claimId: failed.id });
  const completed = withId.find((claim) => claim.payout && payoutState(claim.payout) === 'completed');
  if (completed) return summary(completed, { kind: 'payout-receipt', claimId: completed.id });
  return summary(records[0] ?? null, upcoming ? { kind: 'qr-pass' } : { kind: 'none' });
}

/** The claim a payout belongs to, by claim id or by the payout reference a notice carries. */
export function findPayoutClaim(overview: WalletOverview | null | undefined, match: { claimId?: string; reference?: string }) {
  const records: AnyClaim[] = [...(overview?.currentClaim ? [overview.currentClaim] : []), ...(overview?.claims ?? [])];
  return records.find((claim) => claim.payout && (
    (match.claimId && claim.id === match.claimId) || (match.reference && claim.payout.referenceNo === match.reference))) ?? null;
}
