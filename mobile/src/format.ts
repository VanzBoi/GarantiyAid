/** Picks the English or Bisaya text for the current language. */
export type Translate = (en: string, bs: string) => string;

const manilaTimeZone = 'Asia/Manila';

export function formatDate(date: string) {
  return new Intl.DateTimeFormat('en-PH', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
}

export function formatTimeSlot(start: string, end: string) {
  const formatter = new Intl.DateTimeFormat('en-PH', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: manilaTimeZone,
  });
  return `${formatter.format(new Date(start))} - ${formatter.format(new Date(end))}`;
}

export function formatDateTime(value: string) {
  return new Intl.DateTimeFormat('en-PH', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: manilaTimeZone,
  }).format(new Date(value));
}

export function formatQueueNumber(queueNumber: number) {
  return `#${String(queueNumber).padStart(3, '0')}`;
}

export function formatStatus(status: string) {
  return status
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

export function formatDocumentType(type: string, t: (en: string, bs: string) => string) {
  const labels: Record<string, string> = {
    proof_of_residency: t('Proof of residence', 'Pamatuod sa pinuy-anan'),
    valid_id: t('Identification document', 'Dokumento sa pagkaila'),
    other: t('Other requested document', 'Laing gipangayo nga dokumento'),
    birth_certificate: t('Birth certificate', 'Sertipiko sa pagkatawo'),
    barangay_certificate: t('Barangay certificate', 'Sertipiko sa barangay'),
    medical_certificate: t('Medical certificate', 'Medikal nga sertipiko'),
    pwd_id: t('PWD ID', 'PWD ID'), senior_citizen_id: t('Senior citizen ID', 'Senior citizen ID'),
  };
  return labels[type] ?? formatStatus(type);
}

export function formatClaimStatus(status: string, t: (en: string, bs: string) => string, deliveryMode?: string) {
  const labels: Record<string, string> = {
    not_claimed: t('Scheduled', 'Naka-iskedyul'),
    pending: t('Pending verification', 'Nagpaabot sa pag-verify'),
    verified: t('Verified · awaiting release', 'Napamatud-an · nagpaabot sa paghatag'),
    claimed: deliveryMode === 'physical_goods' || deliveryMode === 'physical_cash' ? t('Received', 'Nadawat') : t('Claimed', 'Na-claim'),
    rejected: t('Rejected', 'Gisalikway'), voided: t('Voided', 'Gikansela'),
  };
  return labels[status] ?? formatStatus(status);
}

type ClaimLike = { distributionId: string; status: string };

/**
 * The claim record for a distribution once staff have scanned its pass: 'verified' after the QR check, then
 * 'claimed' when the assistance is released ('completed' on the standalone backend).
 */
export function scannedClaim<A extends ClaimLike, B extends ClaimLike>(
  wallet: { currentClaim: A | null; claims: B[] } | null | undefined,
  distributionId: string,
): A | B | undefined {
  const records: (A | B)[] = [...(wallet?.currentClaim ? [wallet.currentClaim] : []), ...(wallet?.claims ?? [])];
  return records.find((claim) => claim.distributionId === distributionId && ['verified', 'claimed', 'completed'].includes(claim.status));
}

export function formatTransactionType(type: string, t: (en: string, bs: string) => string) {
  if (type === 'benefit_reversal') return t('Assistance reversal', 'Pagbalik sa narekord nga ayuda');
  if (type === 'simulated_credit') return t('Simulated credit', 'Simulated nga credit');
  if (type === 'simulated_transfer_out') return t('Simulated transfer sent', 'Simulated nga gipadala');
  if (type === 'simulated_transfer_in') return t('Simulated transfer received', 'Simulated nga nadawat');
  if (type === 'simulated_gcash_payout') return t('Simulated GCash payout', 'Simulated GCash payout');
  if (type === 'cash_handover') return t('Cash handed over', 'Cash nga gihatag');
  if (type === 'benefit_credit') return t('Assistance credit', 'Credit sa ayuda');
  return t('Assistance ledger entry', 'Narekord nga ayuda');
}

/** Program name, or a wallet label for simulated entries that are not tied to a claim. */
export function transactionSource(
  entry: { program: { name: string } | null; counterpartyWalletNumber?: string | null },
  t: (en: string, bs: string) => string,
) {
  if (entry.program) return entry.program.name;
  return entry.counterpartyWalletNumber
    ? t(`Simulated wallet · ${entry.counterpartyWalletNumber}`, `Simulated wallet · ${entry.counterpartyWalletNumber}`)
    : t('Simulated wallet', 'Simulated wallet');
}
