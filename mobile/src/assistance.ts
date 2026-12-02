import type { BeneficiaryNotification, ClaimRecord, PickupAssignment, PickupPackage, WalletOverview } from './api';

type Translate = (en: string, bs: string) => string;

/** Shown on every demo receipt: the ledger behind it is a simulation and no money moves through the app. */
export const SIMULATION_LABEL = { en: 'Simulation · No real funds transferred', bs: 'Simulation · Walay tinuod nga kuwarta nga gibalhin' };

/** Whole pesos without centavos (₱1,000), otherwise two decimals (₱1,250.50). */
export function pesoShort(amount: number) {
  const whole = Math.round(amount * 100) % 100 === 0;
  return `₱${amount.toLocaleString('en-PH', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}

/** "1 food pack", "5 kg rice": the quantity, the unit when the name does not already say it, and the name. */
export function formatPackage(item: PickupPackage | null | undefined) {
  if (!item) return '';
  const name = item.name?.trim() ?? '';
  const unit = item.unit?.trim() ?? '';
  // "Food pack" reads "food pack" after a number; names that start with an acronym (NFA rice) keep their case.
  const lowered = /^[A-Z][a-z]/.test(name) ? name[0].toLowerCase() + name.slice(1) : name;
  const showUnit = unit && !name.toLowerCase().includes(unit.toLowerCase());
  // More than one: "2 hygiene kits", "3 sacks rice"; short measures (kg, L) stay as they are.
  const many = (item.quantity ?? 1) > 1;
  const plural = (word: string) => !many || word.length < 3 || /s$/i.test(word) ? word
    : /(x|ch|sh)$/i.test(word) ? `${word}es` : `${word}s`;
  const counted = showUnit ? lowered : plural(lowered || unit);
  return [item.quantity ?? '', showUnit ? plural(unit) : '', counted].filter((part) => part !== '').join(' ');
}

/** What the pickup hands over: "₱1,000 cash" or "1 food pack". */
export function pickupWhat(item: { mode: 'cash' | 'goods'; amount: number | null; package: PickupPackage | null }, t: Translate) {
  if (item.mode === 'cash') return t(`${pesoShort(item.amount ?? 0)} cash`, `${pesoShort(item.amount ?? 0)} nga cash`);
  return formatPackage(item.package) || t('Goods', 'Mga butang');
}

/** The pickup's date (YYYY-MM-DD) in Philippine time. */
export function pickupDate(slotStart: string) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(slotStart));
}

/** "Wed, Dec 2 · 8:00 AM–10:00 AM" in Philippine time. */
export function pickupWhen(pickup: Pick<PickupAssignment, 'slotStart' | 'slotEnd'>) {
  const day = new Intl.DateTimeFormat('en-PH', { timeZone: 'Asia/Manila', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(pickup.slotStart));
  const time = new Intl.DateTimeFormat('en-PH', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' });
  return `${day} · ${time.format(new Date(pickup.slotStart))}–${time.format(new Date(pickup.slotEnd))}`;
}

export function pickupStateLabel(pickup: Pick<PickupAssignment, 'status' | 'mode'>, t: Translate) {
  if (pickup.status === 'ready_for_handover') return pickup.mode === 'cash' ? t('Ready for cash pickup', 'Andam na kuhaon ang cash')
    : t('Ready for goods pickup', 'Andam na kuhaon ang mga butang');
  if (pickup.status === 'awaiting_credit') return t('Verified · waiting for DSWD', 'Na-verify · naghulat sa DSWD');
  if (pickup.status === 'under_review') return t('Under review', 'Gisusi pa');
  return t('Scheduled for pickup', 'Naka-iskedyul nga kuhaon');
}

export const pickupStateTone = (status: string) =>
  status === 'ready_for_handover' ? 'success' as const : status === 'under_review' ? 'error' as const : status === 'awaiting_credit' ? 'warning' as const : 'info' as const;

const physical = (claim: { deliveryMode?: string }) => claim.deliveryMode === 'physical_cash' || claim.deliveryMode === 'physical_goods';

export type AssistanceSummary = {
  /** False on staff backends without physical pickups (before 31daa13); the screen then shows the older layout. */
  supported: boolean;
  /** Cash not handed over yet: scheduled plus ready. It falls only when staff confirm a cash handover. */
  cashRemaining: number;
  /** Cash still to be verified at the event (or verified and waiting for DSWD, or under review). */
  scheduledCash: number;
  /** Cash DSWD authorized after verification; staff hand it over at the counter. */
  readyCash: number;
  cash: PickupAssignment[];
  goods: PickupAssignment[];
  /** Pickups staff handed over, newest first, each with its receipt. */
  received: ClaimRecord[];
};

/** The beneficiary's cash and goods pickups and what they already received, from the wallet reply. */
export function assistanceSummary(overview: WalletOverview | null | undefined): AssistanceSummary {
  const pickups = overview?.pickups ?? [];
  const cash = pickups.filter((pickup) => pickup.mode === 'cash');
  const goods = pickups.filter((pickup) => pickup.mode !== 'cash');
  const cents = (items: PickupAssignment[]) => items.reduce((sum, pickup) => sum + Math.round((pickup.amount ?? 0) * 100), 0);
  const ready = cash.filter((pickup) => pickup.status === 'ready_for_handover');
  const readyCents = cents(ready);
  const totalCents = cents(cash);
  const received = (overview?.claims ?? []).filter((claim) => claim.status === 'claimed' && physical(claim))
    .sort((a, b) => (b.releasedAt ?? b.claimedAt ?? '').localeCompare(a.releasedAt ?? a.claimedAt ?? ''));
  return {
    supported: Array.isArray(overview?.pickups),
    cashRemaining: typeof overview?.cashRemaining === 'number' ? overview.cashRemaining : totalCents / 100,
    scheduledCash: (totalCents - readyCents) / 100,
    readyCash: readyCents / 100,
    cash, goods, received,
  };
}

type Match = { scheduleId?: string | null; distributionId?: string | null };

/** The open pickup for a schedule, or for the event when only the event is known. */
export function findPickup(overview: WalletOverview | null | undefined, match: Match) {
  const pickups = overview?.pickups ?? [];
  return (match.scheduleId && pickups.find((pickup) => pickup.scheduleId === match.scheduleId))
    || (match.distributionId && pickups.find((pickup) => pickup.distributionId === match.distributionId)) || null;
}

/** The received (handed-over) pickup claim, by claim, schedule or event. */
export function findReceivedClaim(overview: WalletOverview | null | undefined, match: Match & { claimId?: string | null }) {
  const claims = (overview?.claims ?? []).filter((claim) => claim.status === 'claimed' && physical(claim));
  return (match.claimId && claims.find((claim) => claim.id === match.claimId))
    || (match.scheduleId && claims.find((claim) => claim.scheduleId === match.scheduleId))
    || (match.distributionId && claims.find((claim) => claim.distributionId === match.distributionId)) || null;
}

/** The ledger entry for a received cash claim (its handover reference). */
export function handoverEntry(overview: WalletOverview | null | undefined, claimId: string) {
  return overview?.transactions.find((entry) => entry.claimId === claimId && entry.type === 'cash_handover') ?? null;
}

// The server's English notice titles (mobileNotifications.service.js), which name the pickup event.
const NOTICE_EVENTS: Record<string, 'scheduled' | 'rescheduled' | 'cash-ready' | 'verified' | 'cash-received' | 'goods-received' | 'cancelled'> = {
  'Claiming schedule available': 'scheduled',
  'Pickup schedule updated': 'rescheduled',
  'Claiming schedule changed': 'rescheduled',
  'Cash pickup ready': 'cash-ready',
  'Claim identity verified': 'verified',
  'Cash handover recorded': 'cash-received',
  'Assistance release recorded': 'goods-received',
  'Pickup cancelled': 'cancelled',
};

export type NoticeTarget = { kind: 'pickup'; scheduleId: string } | { kind: 'receipt'; claimId: string };
export type PickupNoticeView = { title: string | null; message: string | null; target: NoticeTarget | null };

/**
 * For a pickup notice: the title that names the aid ("₱1,000 cash pickup scheduled", "1 food pack ready for pickup",
 * "Cash received") and the record it opens, the pickup details or, once handed over, the receipt. Null for notices
 * that are not about a pickup this account can see.
 */
export function pickupNotice(notice: Pick<BeneficiaryNotification, 'title' | 'scheduleId' | 'distributionId'>,
  overview: WalletOverview | null | undefined, t: Translate): PickupNoticeView | null {
  const event = NOTICE_EVENTS[notice.title];
  if (!event || !overview?.pickups) return null;
  const pickup = findPickup(overview, notice);
  const claim = findReceivedClaim(overview, notice);
  if (!pickup && !claim) return null;
  const subject = pickup ?? {
    mode: claim!.deliveryMode === 'physical_cash' ? 'cash' as const : 'goods' as const,
    amount: claim!.amount, package: claim!.package ?? null,
  };
  const what = pickupWhat(subject, t);
  const cash = subject.mode === 'cash';
  const title = {
    scheduled: cash ? t(`${what} pickup scheduled`, `Naka-iskedyul ang ${what} pickup`) : t(`${what} ready for pickup`, `Andam na kuhaon ang ${what}`),
    rescheduled: t(`${what} pickup rescheduled`, `Giusab ang iskedyul sa ${what} pickup`),
    'cash-ready': t(`${what} ready for handover`, `Andam na ihatag ang ${what}`),
    verified: t(`Claim verified · ${what}`, `Na-verify ang claim · ${what}`),
    'cash-received': t('Cash received', 'Nadawat ang cash'),
    'goods-received': t('Goods received', 'Nadawat ang mga butang'),
    cancelled: null,
  }[event];
  const received = event === 'cash-received' || event === 'goods-received';
  // The text is written from the records: the server's own text can carry raw timestamps.
  const queue = pickup ? `#${String(pickup.queueNumber).padStart(3, '0')}` : '';
  const message = (event === 'scheduled' || event === 'rescheduled') && pickup
    ? t(`${pickup.program.name} · ${pickup.title}. ${pickup.location} · ${pickupWhen(pickup)} · Queue ${queue}.`,
      `${pickup.program.name} · ${pickup.title}. ${pickup.location} · ${pickupWhen(pickup)} · Pila ${queue}.`)
    : received && claim
    ? t(`${what} handed over for ${claim.program.name}.${claim.receipt ? ` Receipt ${claim.receipt.number}.` : ''}`,
      `Nadawat ang ${what} para sa ${claim.program.name}.${claim.receipt ? ` Resibo ${claim.receipt.number}.` : ''}`)
    : null;
  const target: NoticeTarget | null = event === 'cancelled' ? null
    : received && claim ? { kind: 'receipt', claimId: claim.id }
    : pickup ? { kind: 'pickup', scheduleId: pickup.scheduleId }
    : claim ? { kind: 'receipt', claimId: claim.id } : null;
  return { title, message, target };
}
