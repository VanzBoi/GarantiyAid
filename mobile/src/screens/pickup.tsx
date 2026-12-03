import React, { useCallback, useRef, useState } from 'react';
import { AppState, Pressable, Share, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Banknote, CalendarDays, ChevronRight, CircleCheck, Clock3, Hash, MapPin, Package, QrCode, ReceiptText, ScanFace, Share2, ShieldCheck } from 'lucide-react-native';
import {
  Badge,
  Button,
  Card,
  DetailRow,
  Divider,
  go,
  IconCircle,
  KeyValue,
  LoadingSkeleton,
  Notice,
  Page,
  styles,
  Txt,
  usePullRefresh,
} from '../components';
import { rateLimitWait, type ClaimRecord, type PickupAssignment, type WalletOverview } from '../api';
import { livePickupUpdates } from '../realtime';
import {
  findPickup,
  findReceivedClaim,
  formatPackage,
  handoverEntry,
  pickupDate,
  pickupStateLabel,
  pickupStateTone,
  pickupWhat,
  pesoShort,
  SIMULATION_LABEL,
} from '../assistance';
import { useAccountStatus, useDemo } from '../state';
import { canUseQrPass } from '../account-state';
import { faceProfileSaved, faceSetupGuide, pickupVerification } from '../status-guide';
import { formatDate, formatDateTime, formatQueueNumber, formatTimeSlot } from '../format';
import { colors as c } from '../theme';

type Translate = (en: string, bs: string) => string;

/**
 * Keeps an open pickup screen current. With a live connection the server says when staff verify, authorize or hand
 * over (beneficiary.updated) and the bridge reads the records again. Every 10 seconds, while the screen is in front,
 * this also reads them when the live path cannot cover a step:
 * - the live connection dropped (offline, server restarting): any assigned pickup;
 * - the server does not send the pickup steps live (staff backend ef75d45 and older): a pickup under way.
 * Nothing is read while the server is asking the app to wait (429).
 */
export function usePickupRefresh(wallet: WalletOverview | null | undefined, refresh: () => unknown, liveUpdates: boolean) {
  const pickups = wallet?.pickups ?? [];
  const underway = pickups.some((pickup) => pickup.status === 'awaiting_credit' || pickup.status === 'ready_for_handover');
  const watch = useRef({ live: liveUpdates, underway, refresh });
  watch.current = { live: liveUpdates, underway, refresh };
  useFocusEffect(useCallback(() => {
    if (!pickups.length) return;
    let timer: ReturnType<typeof setInterval> | null = null;
    const tick = () => {
      const { live, underway: busy, refresh: read } = watch.current;
      if (rateLimitWait() > 0) return;
      if (live && (livePickupUpdates() || !busy)) return;
      void read();
    };
    const start = () => { timer ??= setInterval(tick, 10_000); };
    const stop = () => { if (timer) clearInterval(timer); timer = null; };
    if (AppState.currentState === 'active') start();
    const subscription = AppState.addEventListener('change', (state) => (state === 'active' ? start() : stop()));
    return () => { stop(); subscription.remove(); };
  }, [pickups.length > 0]));
}

export const openPickup = (scheduleId: string) => router.push({ pathname: '/pickup/[step]', params: { step: 'details', scheduleId } });
export const openPickupReceipt = (claimId: string) => router.push({ pathname: '/pickup/[step]', params: { step: 'receipt', claimId } });
/** The QR pass for this pickup's event only, so the right pass opens when several programs are active. */
export const openPickupQr = (pickup: Pick<PickupAssignment, 'distributionId'>) => go('qr-pass', { distributionId: pickup.distributionId });

export function SimulationLabel({ t }: { t: Translate }) {
  return <Badge center tone="info">{t(SIMULATION_LABEL.en, SIMULATION_LABEL.bs)}</Badge>;
}

function stateHelp(pickup: PickupAssignment, t: Translate) {
  if (pickup.status === 'ready_for_handover') return pickup.mode === 'cash'
    ? t('Your claim is verified and DSWD authorized the cash. Go to the counter; staff hand it over and record it.',
      'Na-verify ang imong claim ug gi-awtorisar sa DSWD ang cash. Adto sa counter; ihatag ug irekord kini sa staff.')
    : t('Your claim is verified. Go to the counter; staff hand over the goods and record it.',
      'Na-verify ang imong claim. Adto sa counter; ihatag ug irekord sa staff ang mga butang.');
  if (pickup.status === 'awaiting_credit') return t('Staff verified your claim. The cash is ready for handover once DSWD authorizes it.',
    'Na-verify sa staff ang imong claim. Andam na ihatag ang cash inig awtorisar sa DSWD.');
  if (pickup.status === 'under_review') return t('Staff are reviewing this claim. Talk to staff before you go to the counter.',
    'Gisusi pa sa staff kini nga claim. Pakigsulti sa staff sa dili pa moadto sa counter.');
  return pickup.canShowQr
    ? t('Show this pickup\'s claim QR to staff at the venue. They verify it before the handover.',
      'Ipakita sa staff sa lugar ang claim QR niini nga pickup. I-verify nila kini sa dili pa ihatag.')
    : t('Staff verify you at the venue with the method this event uses (face, signature or a manual check).',
      'I-verify ka sa staff sa lugar gamit ang paagi niini nga event (nawong, pirma o manwal nga pagsusi).');
}

/** One assigned pickup: what, where, when, the queue number, and the claim QR for this event. */
export function PickupCard({ pickup, t, detailed = false }: { pickup: PickupAssignment; t: Translate; detailed?: boolean }) {
  const cash = pickup.mode === 'cash';
  // The office issues a claim QR only after the Admin approves the identity; until then the card says who acts next.
  const account = useAccountStatus();
  const qrReady = canUseQrPass(account);
  const identity = account.kind === 'linked' ? account.identity : null;
  const { overview, biometrics } = useDemo();
  // How staff check this pickup; face setup comes up only for a pickup that checks the face and is not verified yet.
  const method = pickupVerification(pickup, overview, t);
  const faceStep = method.checksFace && pickup.status === 'scheduled';
  const faceReady = faceProfileSaved(biometrics);
  const face = faceStep && !faceReady ? faceSetupGuide(biometrics, t, true) : null;
  const header = (
    <View style={[styles.row, { alignItems: 'flex-start', gap: 12 }]}>
      <IconCircle icon={cash ? Banknote : Package} tone={cash ? 'green' : 'amber'} size={44} square />
      <View style={{ flex: 1, gap: 4 }}>
        <Txt variant="label" numberOfLines={2}>{pickup.program.name}</Txt>
        {pickup.title ? <Txt variant="small" numberOfLines={2}>{pickup.title}</Txt> : null}
        <Badge tone={pickupStateTone(pickup.status)}>{pickupStateLabel(pickup, t)}</Badge>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 2, maxWidth: '40%' }}>
        <Txt variant="label" style={{ color: cash ? c.greenInk : c.text, textAlign: 'right' }}>
          {cash ? pesoShort(pickup.amount ?? 0) : formatPackage(pickup.package)}
        </Txt>
        {!detailed && <ChevronRight size={18} color={c.muted} />}
      </View>
    </View>
  );
  return (
    <Card style={{ gap: 12 }}>
      {detailed ? header : (
        <Pressable accessibilityRole="button" accessibilityLabel={`${t('Open pickup details', 'Ablihi ang detalye sa pickup')}: ${pickup.program.name}, ${pickupWhat(pickup, t)}`}
          onPress={() => openPickup(pickup.scheduleId)}>
          {header}
        </Pressable>
      )}
      <DetailRow icon={MapPin} label={t('Venue', 'Lugar')} value={pickup.location} />
      <DetailRow icon={CalendarDays} label={t('Date', 'Petsa')} value={formatDate(pickupDate(pickup.slotStart))} />
      <DetailRow icon={Clock3} label={t('Time', 'Oras')} value={formatTimeSlot(pickup.slotStart, pickup.slotEnd)} />
      <DetailRow icon={Hash} label={t('Queue number', 'Numero sa pila')} value={formatQueueNumber(pickup.queueNumber)} />
      <DetailRow icon={ShieldCheck} label={t('Verification', 'Paagi sa pagsusi')} value={method.label} />
      {faceStep && faceReady ? (
        <Notice tone="success">{t('Face setup complete. Go to your scheduled pickup.', 'Kompleto na ang face setup. Adto sa imong naka-iskedyul nga pickup.')}</Notice>
      ) : null}
      {face ? (
        <>
          <Notice tone="warning">{t('This pickup checks your face.', 'Kini nga pickup mosusi sa imong nawong.')} {face.status}. {face.next}</Notice>
          <Button variant="outline" icon={ScanFace} onPress={() => router.push({ pathname: '/flow/[step]', params: { step: 'capture' } })}>{t('Face setup for pickup', 'Face setup para sa pickup')}</Button>
        </>
      ) : null}
      {detailed && <Notice tone={pickup.status === 'under_review' ? 'warning' : 'info'}>{stateHelp(pickup, t)}</Notice>}
      {pickup.canShowQr && qrReady && (
        <Button icon={QrCode} onPress={() => openPickupQr(pickup)}>{t('Show Claim QR', 'Ipakita ang Claim QR')}</Button>
      )}
      {pickup.canShowQr && !qrReady && identity === 'review' ? (
        <Notice persist>{t('Your Claim QR opens after the Admin approves your identity. Next step: Admin.', 'Maablihan ang imong Claim QR human aprobahan sa Admin ang imong identity. Sunod nga lakang: Admin.')}</Notice>
      ) : null}
      {pickup.canShowQr && !qrReady && (identity === 'required' || identity === 'correction') ? (
        <Button variant="outline" icon={QrCode} onPress={() => router.push('/identity')}>{t('Verify your identity to get the QR', 'I-verify ang identity aron makuha ang QR')}</Button>
      ) : null}
    </Card>
  );
}

/** A handed-over pickup in the Received history; it opens its receipt. */
export function ReceivedCard({ claim, t }: { claim: ClaimRecord; t: Translate }) {
  const cash = claim.deliveryMode === 'physical_cash';
  const what = cash ? pesoShort(claim.amount) : formatPackage(claim.package) || t('Goods', 'Mga butang');
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${t('Open receipt', 'Ablihi ang resibo')}: ${claim.program.name}, ${what}`}
      onPress={() => openPickupReceipt(claim.id)}>
      <Card style={{ gap: 8 }}>
        <View style={[styles.row, { alignItems: 'flex-start', gap: 12 }]}>
          <IconCircle icon={CircleCheck} tone="green" size={40} square />
          <View style={{ flex: 1, gap: 3 }}>
            <Txt variant="label" numberOfLines={2}>{claim.program.name}</Txt>
            <Txt variant="small">
              {cash ? t('Cash received', 'Nadawat ang cash') : t('Goods received', 'Nadawat ang mga butang')}
              {claim.releasedAt ? ` · ${formatDateTime(claim.releasedAt)}` : ''}
            </Txt>
            {claim.receipt ? <Txt variant="small">{t('Receipt', 'Resibo')} {claim.receipt.number}</Txt> : null}
          </View>
          <View style={{ alignItems: 'flex-end', gap: 2, maxWidth: '40%' }}>
            <Txt variant="label" style={{ textAlign: 'right' }}>{what}</Txt>
            <ChevronRight size={18} color={c.muted} />
          </View>
        </View>
      </Card>
    </Pressable>
  );
}

/** Routes: /pickup/details?scheduleId=…, /pickup/receipt?claimId=… (or ?scheduleId=… once handed over). */
export function PickupScreen() {
  const { step, scheduleId, claimId } = useLocalSearchParams<{ step: string; scheduleId?: string; claimId?: string }>();
  const { wallet, walletLoading, walletError, refreshWallet, refreshOverview, refreshNotifications, liveUpdates, t } = useDemo();
  usePullRefresh(() => Promise.all([refreshWallet(), refreshOverview()]));
  usePickupRefresh(wallet, () => Promise.all([refreshWallet(), refreshNotifications()]), liveUpdates);
  const pickup = step === 'details' ? findPickup(wallet, { scheduleId }) : null;
  // A pickup leaves the list when staff record the handover; its notice then opens the receipt instead.
  const claim = pickup ? null : findReceivedClaim(wallet, { claimId, scheduleId });
  const title = claim ? t('Receipt', 'Resibo') : t('Pickup details', 'Detalye sa pickup');
  if (walletLoading && !wallet) return <Page title={title}><LoadingSkeleton label={t('Loading your assistance…', 'Nag-load sa imong ayuda…')} /></Page>;
  if (walletError && !wallet) {
    return (
      <Page title={title}>
        <Notice tone="error">{t('Your assistance records could not be loaded.', 'Wala ma-load ang imong rekord sa ayuda.')}</Notice>
        <Button onPress={() => void refreshWallet()}>{t('Try again', 'Sulayi pag-usab')}</Button>
      </Page>
    );
  }
  if (pickup) {
    return (
      <Page title={title}>
        <PickupCard pickup={pickup} t={t} detailed />
        <Button variant="ghost" onPress={() => router.navigate('/(tabs)/wallet')}>{t('Back to My Assistance', 'Balik sa Akong Ayuda')}</Button>
      </Page>
    );
  }
  if (claim) return <Page title={title}><PickupReceipt claim={claim} t={t} /></Page>;
  return (
    <Page title={title}>
      <Notice persist>{t('This pickup is no longer on your account. Staff may have cancelled or moved it. Pull down to refresh, or open My Assistance.',
        'Wala na kini nga pickup sa imong account. Basin gikansela o gibalhin kini sa staff. I-drag paubos aron i-refresh, o ablihi ang Akong Ayuda.')}</Notice>
      <Button onPress={() => router.navigate('/(tabs)/wallet')}>{t('Open My Assistance', 'Ablihi ang Akong Ayuda')}</Button>
    </Page>
  );
}

function PickupReceipt({ claim, t }: { claim: ClaimRecord; t: Translate }) {
  const { wallet } = useDemo();
  const [shareError, setShareError] = useState(false);
  const cash = claim.deliveryMode === 'physical_cash';
  const entry = cash ? handoverEntry(wallet, claim.id) : null;
  const what = cash ? pesoShort(claim.amount) : formatPackage(claim.package) || t('Goods', 'Mga butang');
  const when = claim.releasedAt ?? claim.claimedAt;
  const share = async () => {
    setShareError(false);
    try {
      await Share.share({ message: [
        `GarantiyAid ${cash ? 'cash' : 'goods'} pickup receipt`,
        `Program: ${claim.program.name}`,
        `${cash ? 'Amount' : 'Goods'}: ${cash ? pesoShort(claim.amount) : formatPackage(claim.package)}`,
        when ? `Received: ${formatDateTime(when)}` : '',
        claim.receipt ? `Receipt No.: ${claim.receipt.number}` : '',
        entry ? `Reference No.: ${entry.reference}` : '',
        SIMULATION_LABEL.en,
      ].filter(Boolean).join('\n') });
    } catch {
      setShareError(true);
    }
  };
  return (
    <>
      <View style={{ alignItems: 'center', gap: 8 }}>
        <IconCircle icon={cash ? Banknote : Package} tone="green" size={64} />
        <Txt variant="label">{cash ? t('Cash received', 'Nadawat ang cash') : t('Goods received', 'Nadawat ang mga butang')}</Txt>
        <Txt variant="display" style={{ color: c.greenInk, textAlign: 'center' }}>{what}</Txt>
        <Badge center tone="success">{t('Handover recorded', 'Narekord ang paghatag')}</Badge>
      </View>
      <Divider dashed />
      <Card style={{ gap: 12 }}>
        <KeyValue label={t('Program', 'Programa')} value={claim.program.name} />
        <KeyValue label={cash ? t('Amount', 'Kantidad') : t('Goods', 'Mga butang')} value={what} />
        <KeyValue label={t('Pickup date', 'Petsa sa pickup')} value={formatDate(claim.date)} />
        {when ? <KeyValue label={t('Received', 'Nadawat')} value={formatDateTime(when)} /> : null}
        {claim.receipt ? <KeyValue label={t('Receipt No.', 'Numero sa resibo')} value={claim.receipt.number} strong /> : null}
        {entry ? <KeyValue label={t('Reference No.', 'Numero sa reperensya')} value={entry.reference} /> : null}
      </Card>
      <SimulationLabel t={t} />
      {!claim.receipt && <Notice persist>{t('Staff have not issued the receipt number yet. Pull down to refresh.', 'Wala pa ihatag sa staff ang numero sa resibo. I-drag paubos aron i-refresh.')}</Notice>}
      {shareError && <Notice tone="error">{t('Sharing is not available on this device.', 'Dili magamit ang pag-share niini nga device.')}</Notice>}
      <Button variant="outline" icon={Share2} onPress={() => void share()}>{t('Share receipt', 'I-share ang resibo')}</Button>
      <Button variant="ghost" icon={ReceiptText} onPress={() => router.navigate('/(tabs)/wallet')}>{t('Back to My Assistance', 'Balik sa Akong Ayuda')}</Button>
    </>
  );
}
