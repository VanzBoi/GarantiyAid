import { BiometricSummary } from './biometrics';
import { RecordsNotice } from '../records-notice';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, Share, StyleSheet, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  Bell,
  BookOpen,
  Bot,
  CalendarDays,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  ClipboardList,
  Clock3,
  FileText,
  History,
  Languages,
  KeyRound,
  Landmark,
  ListChecks,
  LogOut,
  Mail,
  ScanLine,
  MapPin,
  Package,
  Plus,
  QrCode,
  ReceiptText as ReceiptIcon,
  ScanFace,
  Send,
  Share2,
  ShieldCheck,
  UserRound,
  Wallet as WalletIcon,
} from 'lucide-react-native';
import {
  Badge,
  Button,
  Card,
  ConfirmationModal,
  DetailRow,
  Divider,
  EmptyState,
  flow,
  go,
  GradientCard,
  IconCircle,
  KeyValue,
  LanguageToggle,
  LoadingSkeleton,
  MenuRow,
  Notice,
  NotificationCard,
  Page,
  ProfileAvatar,
  QuickAction,
  SectionHeader,
  SheetModal,
  styles,
  TransactionCard,
  Txt,
  usePullRefresh,
  type TimelineStep,
} from '../components';
import { peso, signedPeso, useDemo } from '../state';
import { BARCODE_SCANNER } from '../build';
import { assistancePrograms, assistanceSummary, selectedProgram } from '../assistance';
import { accountStatus, accountStatusText, type AccountStatus } from '../account-state';
import { applicationGuide, identityGuide, registrationGuide } from '../status-guide';
import { AccountStatusCard } from './home';
import { useAccountStatus } from '../state';
import { friendlyError } from '../errors';
import { PickupCard, ReceivedCard, usePickupRefresh } from './pickup';
import {
  ApiRequestError,
  getOfficeLink,
  DEMO_WALLET,
  IS_SHARED_BACKEND,
  isLinked,
  logout,
  type Beneficiary,
  type BeneficiaryOverview,
  type OfficeLink,
  type ClaimRecord,
  type CurrentClaim,
  type WalletOverview,
  type WalletTransaction,
} from '../api';
import {
  formatDate,
  formatDateTime,
  formatQueueNumber,
  formatStatus,
  formatTimeSlot,
  formatClaimStatus,
  formatTransactionType,
  transactionSource,
} from '../format';
import { enrollmentState, programByCode, programShortName } from '../programs';
import { colors as c, fonts } from '../theme';
import type { Translate } from '../format';


export { claimProgress } from '../claim-progress';

function ClaimReleaseDetails({ claim }: { claim: ClaimRecord | CurrentClaim }) {
  const { t } = useDemo();
  return <>
    {claim.deliveryMode === 'physical_goods' && <DetailRow label={t('Delivery', 'Paghatag')} value={t('Physical assistance', 'Pisikal nga ayuda')} />}
    {claim.verifiedAt && <DetailRow label={t('Verified', 'Napamatud-an')} value={formatDateTime(claim.verifiedAt)} />}
    {claim.package && <DetailRow label={t('Package received', 'Nadawat nga pakete')} value={`${claim.package.name} · ${claim.package.quantity} ${claim.package.unit}`} />}
    {claim.releasedAt && <DetailRow label={t('Released', 'Gihatag')} value={formatDateTime(claim.releasedAt)} />}
    {claim.receipt && <DetailRow label={t('Receipt number', 'Numero sa resibo')} value={claim.receipt.number} />}
    {claim.receipt && <DetailRow label={t('Receipt issued', 'Gihatag ang resibo')} value={formatDateTime(claim.receipt.issuedAt)} />}
    {claim.needsReview && <Notice tone="warning">{t('Staff are reviewing this claim. Contact staff for its current status.', 'Gisusi pa sa staff kini nga claim. Kontaka ang staff alang sa kahimtang niini.')}</Notice>}
  </>;
}

const claimTone = (claim: { status: string; needsReview?: boolean }) =>
  claim.needsReview || ['rejected', 'voided'].includes(claim.status) ? 'error' : ['claimed', 'completed'].includes(claim.status) ? 'success' : 'warning';

/** Digital receipt for a saved ledger entry. Shares plain text only through the system share sheet. */
export function ReceiptBody({ entry, t }: { entry: WalletTransaction; t: Translate }) {
  const [shareError, setShareError] = useState(false);
  const negative = entry.amount < 0;
  const transfer = entry.type.includes('transfer');
  const share = async () => {
    setShareError(false);
    try {
      await Share.share({
        message: [
          'GarantiyAid assistance record',
          `${formatTransactionType(entry.type, (en) => en)}: ${signedPeso(entry.amount)}`,
          `Program: ${transactionSource(entry, (en) => en)}`,
          `Reference No.: ${entry.reference}`,
          `Recorded: ${formatDateTime(entry.createdAt)}`,
          `Status: ${formatStatus(entry.status)}`,
          'This record does not represent a transfer of funds.',
        ].join('\n'),
      });
    } catch {
      setShareError(true);
    }
  };
  return (
    <>
      <View style={{ alignItems: 'center', gap: 8 }}>
        <IconCircle icon={negative ? ArrowUpRight : CircleCheck} tone={negative ? 'error' : 'green'} size={64} />
        <Txt variant="label">{formatTransactionType(entry.type, t)}</Txt>
        <Txt variant="display" style={{ color: negative ? c.error : c.greenInk }}>
          {signedPeso(entry.amount)}
        </Txt>
        <Badge center tone={entry.status === 'completed' ? 'success' : 'warning'}>{formatStatus(entry.status)}</Badge>
      </View>
      <Divider dashed />
      <View style={{ gap: 12 }}>
        <KeyValue label={t('Reference No.', 'Numero sa reperensya')} value={entry.reference} strong />
        <KeyValue label={entry.program ? t('Program', 'Programa') : transfer ? (entry.amount < 0 ? t('Sent to', 'Gipadala ngadto') : t('Received from', 'Nadawat gikan')) : t('Source', 'Gikan')} value={transactionSource(entry, t)} />
        {entry.note ? <KeyValue label={t('Note', 'Nota')} value={entry.note} /> : null}
        <KeyValue label={t('Recorded', 'Girekord')} value={formatDateTime(entry.createdAt)} />
        <KeyValue label={t('Status', 'Kahimtang')} value={formatStatus(entry.status)} />
        {entry.claimStatus ? <KeyValue label={t('Claim status', 'Kahimtang sa claim')} value={formatStatus(entry.claimStatus)} /> : null}
      </View>
      <Divider dashed />
      <Badge center tone="info">{t('Simulation · No real funds transferred', 'Simulation · Walay tinuod nga kuwarta nga gibalhin')}</Badge>
      <Notice>
        {entry.type === 'cash_handover'
          ? t('Staff recorded the cash handover at the pickup counter. This ledger is a demo record.',
            'Girekord sa staff ang paghatag sa cash sa pickup counter. Kini nga ledger usa ka demo nga rekord.')
          : transfer
          ? t('This receipt is for a simulated transfer between demo wallets. No real money moved.',
            'Kini nga resibo para sa simulated transfer tali sa mga demo wallet. Walay tinuod nga kuwarta nga nabalhin.')
          : t(
            'This receipt is a recorded assistance entry. This app does not transfer funds.',
            'Kini nga resibo usa ka rekord sa ayuda. Kini nga app dili magbalhin og kuwarta.',
          )}
      </Notice>
      {shareError && <Notice tone="error">{t('Sharing is not available on this device.', 'Dili magamit ang pag-share niini nga device.')}</Notice>}
      <Button variant="outline" icon={Share2} onPress={() => void share()}>
        {t('Share receipt details', 'I-share ang detalye sa resibo')}
      </Button>
    </>
  );
}

/**
 * My Assistance before the barangay office links the registration: where it stands, what to do, and what this screen
 * shows once it is linked. The server refuses claim records until then, so none are asked for.
 */
function NotLinkedAssistance() {
  const { t } = useDemo();
  const status = useAccountStatus();
  const coming = [
    { icon: Banknote, title: t('Cash to pick up', 'Cash nga kuhaon'),
      body: t('Each cash pickup with its amount, venue, date, time and queue number.', 'Matag cash pickup uban ang kantidad, lugar, petsa, oras ug numero sa pila.') },
    { icon: Package, title: t('Goods to pick up', 'Mga butang nga kuhaon'),
      body: t('Food packs, kits and other goods, with their quantities.', 'Mga food pack, kit ug uban pang butang, uban ang gidaghanon.') },
    { icon: QrCode, title: t('A claim QR for each pickup', 'Claim QR sa matag pickup'),
      body: t('Staff scan it at the venue to verify you.', 'I-scan kini sa staff sa lugar aron ma-verify ka.') },
    { icon: ReceiptIcon, title: t('Receipts', 'Mga resibo'),
      body: t('A receipt for everything you receive.', 'Resibo sa tanan nimong nadawat.') },
  ];
  return (
    <>
      <AccountStatusCard status={status} />
      <SectionHeader title={t('After your account is linked', 'Human ma-link ang imong account')} />
      <Card style={{ gap: 14 }}>
        {coming.map((item) => (
          <View key={item.title} style={[styles.row, { gap: 12, alignItems: 'flex-start' }]}>
            <IconCircle icon={item.icon} size={38} square />
            <View style={{ flex: 1, gap: 2 }}>
              <Txt variant="label">{item.title}</Txt>
              <Txt variant="small">{item.body}</Txt>
            </View>
          </View>
        ))}
      </Card>
    </>
  );
}

/** A line on the blue assistance card: an icon, a small label, and the full value under it (wrapped, never cut off). */
function AssistanceInfoRow({ icon: Icon, label, value, muted }: { icon: typeof MapPin; label: string; value: string; muted?: boolean }) {
  return (
    <View style={s.assistanceRow} accessible accessibilityLabel={`${label}: ${value}`}>
      <View style={s.assistanceIcon}><Icon size={20} color={c.onPrimary} /></View>
      <View style={{ flex: 1, gap: 2 }}>
        <Txt variant="small" style={{ color: '#D9E6FF' }}>{label}</Txt>
        <Txt variant="label" style={[s.assistanceValue, muted && { color: '#D9E6FF', fontFamily: fonts.medium }]}>{value}</Txt>
      </View>
    </View>
  );
}

export function WalletScreen() {
  const { wallet, walletLoading, walletError, refreshWallet, refreshOverview, overview, beneficiary, liveUpdates, t } = useDemo();
  const [selected, setSelected] = useState<WalletTransaction | null>(null);
  // Claim records exist only once the office links the account; before that the server refuses them.
  const linked = isLinked(beneficiary);
  // The barangay office server lists what its mobile API allows besides reading the wallet.
  const canCreateWallet = DEMO_WALLET && (!IS_SHARED_BACKEND || !!wallet?.capabilities?.includes('create_wallet'));
  const canTransfer = DEMO_WALLET && (!IS_SHARED_BACKEND || !!wallet?.capabilities?.includes('transfer'));
  const linkedNow = useRef(linked);
  linkedNow.current = linked;
  // Claim records change at the distribution (QR scanned, assistance released), so read them again when the tab
  // is opened, at most every 15 seconds; the schedule they close is read with them.
  const lastRead = useRef(0);
  const refresh = useRef(() => Promise.all([refreshWallet(), refreshOverview()]));
  refresh.current = () => Promise.all([refreshWallet(), refreshOverview()]);
  useFocusEffect(useCallback(() => {
    if (!linkedNow.current || Date.now() - lastRead.current < 15_000) return;
    lastRead.current = Date.now();
    void refresh.current();
  }, []));
  const entries = wallet?.transactions ?? [];
  const currentClaim = wallet?.currentClaim;
  const aid = assistanceSummary(wallet);
  // Program and venue come from the same pickup record; with several programs the person picks which one to see.
  const programs = assistancePrograms(wallet, overview);
  const [programId, setProgramId] = useState<string | null>(null);
  const shownProgram = selectedProgram(programs, programId);
  // Pickups change within minutes on the day; the live connection and a 10-second fallback keep this screen current.
  usePickupRefresh(wallet, () => refresh.current(), liveUpdates);
  // On a pickup server the received pickups have their own history; the rest (older wallet-paid claims) stay listed.
  const claims = (wallet?.claims ?? []).filter(claim => claim.id !== currentClaim?.id && !(aid.supported && aid.received.includes(claim)));
  const walletTools = (
    <View style={s.grid}>
      {/* Standalone demo server only: credit added by hand. The office system credits verified claims itself. */}
      {!IS_SHARED_BACKEND && <QuickAction style={s.gridItem} label={t('Add credit', 'Dugang credit')} icon={Plus} tone="green"
        disabled={!wallet?.wallet?.walletNumber} caption={wallet?.wallet && !wallet.wallet.walletNumber ? t('Not on this server', 'Wala niini nga server') : undefined}
        onPress={() => router.push('/wallet-action/credit')} />}
      {canTransfer && (
        <QuickAction style={s.gridItem} label={t('Transfer', 'Ibalhin')} icon={Send} tone="accent"
          disabled={!wallet?.wallet?.walletNumber} caption={wallet?.wallet && !wallet.wallet.walletNumber ? t('Not on this server', 'Wala niini nga server') : undefined}
          onPress={() => router.push('/wallet-action/transfer')} />
      )}
      <QuickAction style={s.gridItem} label={t('History', 'Kasaysayan')} icon={History} onPress={() => go('transactions')} />
      {(!IS_SHARED_BACKEND || wallet?.wallet?.walletNumber) && (
        <QuickAction style={s.gridItem} label={t('My wallet QR', 'Akong wallet QR')} icon={QrCode} tone="navy"
          disabled={!wallet?.wallet?.walletNumber} onPress={() => router.push('/wallet-action/qr')} />
      )}
      {/* Wallet QR scanning, for sending transfers: older office-system APKs have no barcode scanner. */}
      {(!IS_SHARED_BACKEND || (canTransfer && BARCODE_SCANNER)) && <QuickAction style={s.gridItem} label={t('Scan QR', 'I-scan ang QR')} icon={ScanLine} tone="primary" onPress={() => router.push('/scan')} />}
      {!aid.supported && <QuickAction style={s.gridItem} label={t('Claim status', 'Kahimtang sa claim')} icon={ListChecks} tone="green" onPress={() => go('claim-status')} />}
    </View>
  );
  return (
    <Page tabs title={t('My Assistance', 'Akong Ayuda')} back={false}>
      {!linked ? (
        <NotLinkedAssistance />
      ) : walletLoading && !wallet ? (
        <LoadingSkeleton label={t('Loading your assistance…', 'Nag-load sa imong ayuda…')} />
      ) : walletError && !wallet ? (
        <>
          <Notice tone="error">
            {t('Your assistance records could not be loaded.', 'Wala ma-load ang imong rekord sa ayuda.')}
          </Notice>
          <Button variant="outline" onPress={() => void refreshWallet()}>
            {t('Try again', 'Sulayi pag-usab')}
          </Button>
        </>
      ) : aid.supported ? (
        <>
          {/* A failed refresh (offline, server restarting) keeps the last records on screen and says so. */}
          {walletError ? <Notice tone="warning">{t('Showing your last saved records. They could not be refreshed; check your connection. They update by themselves when you are back online.',
            'Gipakita ang imong katapusang natipig nga rekord. Wala kini ma-refresh; susiha ang koneksyon. Mo-update kini sa kaugalingon inig balik nimo online.')}</Notice> : null}
          {/* Physical cash and goods pickups (staff backend 31daa13). */}
          <GradientCard>
            <View style={[styles.row, { justifyContent: 'space-between' }]}>
              <Txt variant="caption" style={{ color: '#D2E5FC' }}>{t('TOTAL CASH REMAINING', 'KINATIBUK-ANG CASH NGA NABILIN')}</Txt>
              <Banknote size={22} color="#D2E5FC" />
            </View>
            <Txt variant="number" style={{ color: c.onPrimary, fontSize: 38 }} accessibilityLabel={`${t('Total cash remaining', 'Kinatibuk-ang cash nga nabilin')}: ${peso(aid.cashRemaining)}`}>
              {peso(aid.cashRemaining)}
            </Txt>
            {programs.length > 1 && (
              <View accessibilityRole="tablist" accessibilityLabel={t('Choose a program', 'Pilia ang programa')} style={s.programPicker}>
                {programs.map((program) => {
                  const selected = program.id === shownProgram?.id;
                  return (
                    <Pressable key={program.id} accessibilityRole="tab" accessibilityState={{ selected }} onPress={() => setProgramId(program.id)}
                      style={({ pressed }) => [s.programPill, selected && s.programPillSelected, pressed && { opacity: 0.85 }]}>
                      <Txt variant="small" numberOfLines={1} style={{ color: selected ? c.primary : c.onPrimary, fontFamily: fonts.semibold }}>{program.name}</Txt>
                    </Pressable>
                  );
                })}
              </View>
            )}
            {/* One panel, one full-width line each: long program names and venues show in full instead of being cut off. */}
            <View style={s.assistancePanel}>
              <AssistanceInfoRow icon={ClipboardList} label={t('Program', 'Programa')}
                value={shownProgram?.name ?? t('No program assigned', 'Walay programa nga gi-assign')} muted={!shownProgram} />
              <View style={s.assistanceDivider} />
              <AssistanceInfoRow icon={MapPin} label={t('Distribution Location', 'Lugar sa Pag-apod-apod')}
                value={shownProgram?.location ?? t('Not yet assigned', 'Wala pa ma-assign')} muted={!shownProgram?.location} />
            </View>
            {programs.length > 1 && (
              <Txt variant="small" style={{ color: '#D9E6FF' }}>
                {t('The total covers all your programs.', 'Ang total naglakip sa tanan nimong programa.')}
              </Txt>
            )}
          </GradientCard>
          <Notice>
            {t('Scheduled for pickup: cash assigned to an event that staff have not verified yet. Ready for cash pickup: staff verified your claim and DSWD authorized the cash, so collect it at the counter. The total goes down only after staff confirm the handover.',
              'Naka-iskedyul nga kuhaon: cash nga gi-assign sa event nga wala pa ma-verify sa staff. Andam na kuhaon ang cash: na-verify sa staff ang imong claim ug gi-awtorisar sa DSWD ang cash, busa kuhaa kini sa counter. Mokunhod lang ang total human i-confirm sa staff ang paghatag.')}
          </Notice>
          <SectionHeader title={t('Cash to pick up', 'Cash nga kuhaon')} />
          {aid.cash.length
            ? aid.cash.map((pickup) => <PickupCard key={pickup.scheduleId} pickup={pickup} t={t} />)
            : <Notice>{t('No cash pickup is assigned to you right now.', 'Walay cash pickup nga gi-assign kanimo karon.')}</Notice>}
          <SectionHeader title={t('Goods to pick up', 'Mga butang nga kuhaon')} />
          {aid.goods.length
            ? aid.goods.map((pickup) => <PickupCard key={pickup.scheduleId} pickup={pickup} t={t} />)
            : <Notice>{t('No food packs, kits or other goods are assigned to you right now.', 'Walay food pack, kit o uban pang butang nga gi-assign kanimo karon.')}</Notice>}
          <SectionHeader title={t('Received history', 'Kasaysayan sa nadawat')} />
          {aid.received.length
            ? aid.received.map((claim) => <ReceivedCard key={claim.id} claim={claim} t={t} />)
            : <Notice>{t('Pickups you receive appear here with their receipts.', 'Makita dinhi ang mga pickup nga imong nadawat uban ang ilang resibo.')}</Notice>}
        </>
      ) : (
        <>
          <GradientCard>
            <View style={[styles.row, { justifyContent: 'space-between' }]}>
              <Txt variant="caption" style={{ color: '#D2E5FC' }}>{t('RECORDED BALANCE', 'NAREKORD NGA BALANSE')}</Txt>
              <WalletIcon size={22} color="#D2E5FC" />
            </View>
            <Txt variant="number" style={{ color: c.onPrimary, fontSize: 38 }}>
              {peso(wallet?.wallet?.balance ?? 0)}
            </Txt>
            {!wallet?.wallet && (
              <Txt variant="small" style={{ color: '#D9E6FF' }}>{t('No credit posted yet', 'Wala pay narekord nga credit')}</Txt>
            )}
            {wallet?.wallet?.walletNumber ? (
              <Txt selectable variant="label" style={{ color: '#D9E6FF', letterSpacing: 0.5 }}>
                {t('Wallet no.', 'Wallet no.')} {wallet.wallet.walletNumber}
              </Txt>
            ) : null}
            <Badge tone="light">{t('Simulation only · no real funds', 'Simulation lamang · walay tinuod nga kuwarta')}</Badge>
            {wallet && !wallet.wallet && canCreateWallet ? (
              <Button variant="white" icon={Plus} onPress={() => router.push('/wallet-action/create')}>
                {t('Create wallet', 'Paghimo og wallet')}
              </Button>
            ) : null}
          </GradientCard>
          {walletTools}
          <Notice>
            {wallet?.wallet?.walletNumber
              ? t(
                  'Credits and transfers here are simulated for demonstration. No real money is held or moved. Released assistance appears in your claim history.',
                  'Ang credit ug pagbalhin dinhi kay simulated alang sa demonstration. Walay tinuod nga kuwarta nga matipig o mabalhin. Ang nadawat nga ayuda makita sa kasaysayan sa claim.',
                )
              : t(
                  'This wallet records assistance issued to you. It cannot send or transfer money.',
                  'Kini nga wallet nagrekord sa ayuda nga imong nadawat. Dili kini makapadala o makabalhin og kuwarta.',
                )}
          </Notice>
          <SectionHeader title={t('Current claim', 'Kasamtangang claim')} />
          {currentClaim ? (
            <Card>
              <View style={[styles.row, { justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }]}>
                <Txt variant="label" style={{ flexShrink: 1 }}>{currentClaim.program.name}</Txt>
                <Badge tone={claimTone(currentClaim)}>{formatClaimStatus(currentClaim.status, t, currentClaim.deliveryMode)}</Badge>
              </View>
              <DetailRow icon={CalendarDays} label={t('Schedule', 'Iskedyul')} value={formatDate(currentClaim.date)} />
              <DetailRow icon={WalletIcon} label={t('Recorded value', 'Narekord nga kantidad')} value={peso(currentClaim.amount)} />
              <ClaimReleaseDetails claim={currentClaim} />
              {currentClaim.status === 'not_claimed' && (
                <Button icon={QrCode} onPress={() => go('qr-pass', { distributionId: currentClaim.distributionId })}>{t('Show Claim QR', 'Ipakita ang Claim QR')}</Button>
              )}
            </Card>
          ) : (
            <Notice>
              {t('No upcoming claim is assigned to your account.', 'Walay umaabot nga claim nga gi-assign sa imong account.')}
            </Notice>
          )}
        </>
      )}
      {linked && (!walletError || !!wallet) && (
        <Button variant="ghost" loading={walletLoading} onPress={() => void refresh.current()}>
          {t('Refresh records', 'I-refresh ang records')}
        </Button>
      )}
      {linked && (!walletError || !!wallet) && (!walletLoading || !!wallet) && (
        <>
          {claims.length > 0 || !aid.supported ? <>
            <SectionHeader title={aid.supported ? t('Earlier claim records', 'Mga miaging claim records') : t('Claim history', 'Kasaysayan sa claim')} />
            {claims.length ? claims.map(claim => <Card key={claim.id}>
              <View style={[styles.row, { justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }]}>
                <Txt variant="label" style={{ flexShrink: 1 }}>{claim.program.name}</Txt>
                <Badge tone={claimTone(claim)}>{formatClaimStatus(claim.status, t, claim.deliveryMode)}</Badge>
              </View>
              <DetailRow label={t('Schedule', 'Iskedyul')} value={formatDate(claim.date)} />
              <DetailRow label={t('Recorded value', 'Narekord nga kantidad')} value={peso(claim.amount)} />
              <ClaimReleaseDetails claim={claim} />
            </Card>) : <Notice>{t('No earlier claim records yet.', 'Wala pay miaging claim records.')}</Notice>}
          </> : null}
          {aid.supported && DEMO_WALLET && (canTransfer || entries.length > 0) && <>
            {/* The wallet stays for simulated transfers; the pickups above never depend on it. */}
            <SectionHeader title={t('Wallet', 'Wallet')} />
            {wallet && !wallet.wallet && canCreateWallet ? (
              <Button variant="outline" icon={Plus} onPress={() => router.push('/wallet-action/create')}>
                {t('Create wallet', 'Paghimo og wallet')}
              </Button>
            ) : null}
            {walletTools}
          </>}
          {!aid.supported && <>
            <SectionHeader
              title={t('Recent transactions', 'Bag-ong mga transaksyon')}
              action={t('View all', 'Tan-awa tanan')}
              onAction={() => go('transactions')}
            />
            {entries.length ? (
              <Card style={{ gap: 0, paddingVertical: 2 }}>
                {entries.slice(0, 5).map((entry, index) => (
                  <TransactionCard
                    key={entry.id}
                    first={index === 0}
                    icon={entry.amount < 0 ? ArrowUpRight : ArrowDownLeft}
                    negative={entry.amount < 0}
                    title={formatTransactionType(entry.type, t)}
                    subtitle={`${transactionSource(entry, t)} · ${formatDateTime(entry.createdAt)}`}
                    meta={`${entry.reference} · ${formatStatus(entry.status)}`}
                    amount={signedPeso(entry.amount)}
                    accessibilityLabel={`${t('Open receipt', 'Ablihi ang resibo')}: ${formatDateTime(entry.createdAt)}`}
                    onPress={() => setSelected(entry)}
                  />
                ))}
              </Card>
            ) : (
              <EmptyState
                icon={ReceiptIcon}
                title={t('No wallet history yet', 'Wala pay wallet history')}
                body={t(
                  'Wallet credits appear here when staff record a ledger entry. Physical assistance appears in claim history.',
                  'Makita dinhi ang wallet credits kon morekord ang staff. Ang pisikal nga ayuda makita sa kasaysayan sa claim.',
                )}
              />
            )}
            <Button variant="outline" icon={FileText} onPress={() => go('transactions')}>
              {t('View transaction history', 'Tan-awa ang kasaysayan')}
            </Button>
          </>}
          {/* Every assistance record in one place: schedule, claim progress, the ledger and the QR pass. */}
          <SectionHeader title={t('More', 'Uban pa')} />
          <Card style={{ gap: 0, paddingVertical: 4 }}>
            <MenuRow title={t('Claim status', 'Kahimtang sa claim')} subtitle={t('Your progress from link to claim', 'Imong pag-uswag gikan sa link hangtod sa claim')} icon={ListChecks} tone="green" onPress={() => go('claim-status')} />
            <MenuRow title={t('Claiming schedule', 'Iskedyul sa pag-claim')} icon={CalendarDays} tone="accent" onPress={() => go('schedule')} />
            <MenuRow title={t('Transaction history', 'Kasaysayan sa transaksyon')} subtitle={t('Ledger entries and receipts', 'Mga rekord ug resibo')} icon={History} onPress={() => go('transactions')} last />
          </Card>
        </>
      )}
      <SheetModal
        visible={!!selected}
        title={t('Receipt', 'Resibo')}
        closeLabel={t('Close receipt', 'Sirad-i ang resibo')}
        onClose={() => setSelected(null)}
      >
        {selected ? <ReceiptBody entry={selected} t={t} /> : null}
        <Button onPress={() => setSelected(null)}>{t('Close', 'Sirad-i')}</Button>
      </SheetModal>
    </Page>
  );
}

export function ProfileScreen() {
  const { name, phone, beneficiary, accessToken, overview, t, reset } = useDemo();
  const status = useAccountStatus();
  const [confirming, setConfirming] = useState(false);
  const [logoutLoading, setLogoutLoading] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const signOut = async () => {
    setLogoutLoading(true);
    setLogoutError('');
    try {
      if (accessToken) await logout(accessToken);
      setConfirming(false);
      await reset();
      router.replace('/');
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 401) {
        setConfirming(false);
        await reset();
        router.replace('/');
        return;
      }
      setConfirming(false);
      setLogoutError(error instanceof ApiRequestError ? friendlyError(error, t) : t('Could not log out. Try again.', 'Wala maka-log out. Sulayi pag-usab.'));
    } finally {
      setLogoutLoading(false);
    }
  };
  // The badge names the account's real state; "verified" only after the link and the identity approval.
  const badge = (() => {
    switch (status.kind) {
      case 'linked': return { tone: 'success' as const, text: t('Account linked', 'Na-link ang account') };
      case 'pending': return { tone: 'info' as const, text: t('Request under review', 'Gisusi ang request') };
      case 'correction': return { tone: 'warning' as const, text: t('Correction requested', 'Gipangayo ang pagtul-id') };
      case 'recovery': return { tone: 'warning' as const, text: t('Account recovery', 'Pagbawi sa account') };
      case 'not_linked': return { tone: 'neutral' as const, text: t('Not linked yet', 'Wala pa na-link') };
      case 'unavailable': return { tone: 'error' as const, text: t('Status unavailable', 'Dili makuha ang kahimtang') };
      default: return null;
    }
  })();
  // The same words as Home, Claim status and Verify your identity.
  const identity = status.kind === 'linked' ? identityGuide(beneficiary?.identityStatus, t).status : t('After your account is linked', 'Human ma-link ang imong account');
  return (
    <Page tabs title={t('My Profile', 'Akong Profile')} back={false}>
      <Card style={{ alignItems: 'center', gap: 8, paddingVertical: 22 }}>
        <ProfileAvatar name={name} size={80} verified={status.kind === 'linked' && status.identity === 'approved'} />
        <Txt variant="heading" style={{ textAlign: 'center' }}>{name}</Txt>
        <Txt variant="small">{beneficiary?.contactNumber ?? (phone ? `+63${phone}` : '')}</Txt>
        {badge ? <Badge center tone={badge.tone}>{badge.text}</Badge> : null}
      </Card>

      <RecordsNotice />
      <SectionHeader title={t('Beneficiary account', 'Beneficiary account')} />
      <Card style={{ gap: 0, paddingVertical: 4 }}>
        <MenuRow title={t('Linking status', 'Kahimtang sa pag-link')} subtitle={registrationGuide(status, t)?.status ?? accountStatusText(status, t).title} icon={Landmark} tone="navy"
          onPress={() => (status.kind === 'recovery' ? router.push('/account-recovery') : router.push(IS_SHARED_BACKEND ? '/requests' : '/office-link'))} />
        <MenuRow title={t('Identity verification', 'Pag-verify sa identity')} subtitle={identity} icon={ShieldCheck} tone="green"
          onPress={() => (status.kind === 'linked' ? router.push('/identity') : router.push('/requests'))} />
        {IS_SHARED_BACKEND && <MenuRow title={t('My requests', 'Akong mga request')} subtitle={t('Registration and burial assistance', 'Rehistro ug burial assistance')} icon={FileText} tone="accent" onPress={() => router.push('/requests')} last />}
      </Card>
      <BiometricSummary />
      {status.kind === 'linked' && !!overview?.enrollments?.length && <>
        <SectionHeader title={t('My programs', 'Akong mga programa')} />
        <Card style={{ gap: 0, paddingVertical: 4 }}>
          {overview.enrollments.map((enrollment, index) => <MenuRow key={enrollment.id} icon={Landmark} title={enrollment.program.name}
            subtitle={applicationGuide(enrollment, true, t).status} onPress={() => router.navigate('/(tabs)/programs')}
            last={index === overview.enrollments.length - 1} />)}
        </Card>
      </>}

      <SectionHeader title={t('Personal information', 'Personal nga impormasyon')} />
      <Card style={{ gap: 0, paddingVertical: 4 }}>
        <MenuRow title={t('Name and address', 'Ngalan ug adres')} subtitle={beneficiary?.address ?? undefined} icon={UserRound} onPress={() => go('edit-profile')}
          last={IS_SHARED_BACKEND} />
        {/* The team backend sends `email` only once it supports email verification; until then the row is hidden. */}
        {(!IS_SHARED_BACKEND || beneficiary?.email !== undefined) && <MenuRow title={t('Email address', 'Email address')} subtitle={beneficiary?.email ?? t('Add and verify', 'Idugang ug i-verify')} icon={Mail} tone="accent" onPress={() => router.push('/account/email')} last />}
      </Card>

      <SectionHeader title={t('Account security', 'Seguridad sa account')} />
      <Card style={{ gap: 0, paddingVertical: 4 }}>
        <MenuRow title={t('Change password', 'Usba ang password')} subtitle={beneficiary?.hasPassword ? t('Sign-in security', 'Seguridad sa pagsulod') : t('Set a password', 'Paghimo og password')} icon={KeyRound} onPress={() => router.push('/account/password')} />
        {!IS_SHARED_BACKEND && <MenuRow title={t('Face login', 'Face login')} subtitle={t('Log in with your face on this phone', 'Log in gamit ang nawong niini nga phone')} icon={ScanFace} tone="accent" onPress={() => router.push('/face-login-settings')} />}
        <MenuRow title={t('Notification settings', 'Mga setting sa pahibalo')} icon={Bell} tone="amber" onPress={() => go('notification-settings')} />
        <MenuRow title={t('Security & Privacy', 'Seguridad ug Privacy')} icon={ShieldCheck} tone="green" onPress={() => go('security-privacy')} last />
      </Card>

      <Card style={{ paddingVertical: 12, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <IconCircle icon={Languages} size={40} square tone="accent" />
        <Txt variant="label" style={{ flex: 1 }}>{t('Language', 'Pinulongan')}</Txt>
        <LanguageToggle full />
      </Card>

      {logoutError ? <Notice tone="error">{logoutError}</Notice> : null}
      <Button variant="outline" icon={LogOut} onPress={() => { setLogoutError(''); setConfirming(true); }}>
        {t('Log out', 'Log out')}
      </Button>
      <ConfirmationModal
        visible={confirming}
        icon={LogOut}
        title={t('Log out', 'Log out')}
        message={t('Are you sure you want to log out of your account?', 'Sigurado ka nga mo-log out sa imong account?')}
        cancelLabel={t('Cancel', 'Kanselahon')}
        confirmLabel={t('Log out', 'Log out')}
        loading={logoutLoading}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void signOut()}
      />
    </Page>
  );
}
export const s = StyleSheet.create({
  cardCaption: {
    color: '#D2E5FC',
    fontSize: 11,
    letterSpacing: 1,
    fontFamily: fonts.semibold,
    lineHeight: 15,
  },
  nextStep: {
    gap: 10,
    padding: 14,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  programChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  programChip: {
    flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '100%', paddingHorizontal: 10, paddingVertical: 5,
    borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.16)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.28)',
  },
  programChipApproved: { backgroundColor: '#FFFFFF', borderColor: '#FFFFFF' },
  programChipText: { color: c.onPrimary, fontFamily: fonts.semibold, fontSize: 12, flexShrink: 1 },
  programRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14 },
  programRowDivider: { borderBottomWidth: 1, borderBottomColor: c.outline },
  programMark: { width: 52, height: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  programMarkApproved: { backgroundColor: c.greenSoft },
  programMarkPending: { backgroundColor: c.amberSoft },
  programMarkBlocked: { backgroundColor: c.errorSoft },
  heroBar: { flex: 1, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.25)' },
  bell: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  unreadDot: {
    position: 'absolute',
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#FFB020',
    borderWidth: 2,
    borderColor: c.primary,
    right: 12,
    top: 11,
  },
  dateBlock: {
    width: 58,
    paddingVertical: 8,
    borderRadius: 14,
    backgroundColor: c.primarySoft,
    alignItems: 'center',
  },
  scheduleFacts: { gap: 12, paddingVertical: 4 },
  queuePanel: {
    backgroundColor: c.primarySoft,
    borderRadius: 16,
    padding: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  gridItem: { flexBasis: '30%', minWidth: 80 },
  gridItemWide: { flexBasis: '45%', minWidth: 120 },
  split: { flex: 1, gap: 2, padding: 10, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.12)' },
  assistancePanel: { borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.12)', paddingHorizontal: 14, paddingVertical: 4 },
  assistanceRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  assistanceIcon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.16)' },
  assistanceValue: { color: c.onPrimary, fontSize: 16, lineHeight: 22 },
  assistanceDivider: { height: StyleSheet.hairlineWidth, backgroundColor: 'rgba(255,255,255,0.25)' },
  programPicker: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  programPill: { maxWidth: '100%', minHeight: 36, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 999,
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)', backgroundColor: 'rgba(255,255,255,0.08)' },
  programPillSelected: { backgroundColor: '#FFFFFF', borderColor: '#FFFFFF' },
  queueIcon: { width: 56, height: 56, borderRadius: 16, backgroundColor: c.card, alignItems: 'center', justifyContent: 'center' },
  botBubble: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: c.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  balanceCard: { backgroundColor: c.primary, borderRadius: 18, padding: 20, gap: 8 },
  transaction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 16,
    minHeight: 72,
  },
});
