import { BiometricSummary } from './biometrics';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, Share, StyleSheet, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Bell,
  BookOpen,
  Bot,
  CalendarDays,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Clock3,
  FileText,
  History,
  Info,
  Languages,
  KeyRound,
  Landmark,
  ListChecks,
  LogOut,
  Mail,
  ScanLine,
  MapPin,
  Plus,
  QrCode,
  Receipt as ReceiptIcon,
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
import { assistanceSummary, payoutState, payoutStateLabel, payoutStateTone } from '../assistance';
import {
  ApiRequestError,
  getOfficeLink,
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


/**
 * Claim progress derived only from saved records: the account, enrollment decisions,
 * the published schedule, and staff-recorded claims. Nothing is marked complete without a record.
 */
export function claimProgress(
  t: Translate,
  beneficiary: Beneficiary | null | undefined,
  overview: BeneficiaryOverview | null | undefined,
  wallet: WalletOverview | null | undefined,
): TimelineStep[] {
  const enrollments = overview?.enrollments ?? [];
  const approved = enrollments.find((item) => item.status === 'approved' || item.status === 'active');
  const blocked = enrollments.find((item) => ['rejected', 'suspended', 'withdrawn'].includes(item.status));
  const pending = enrollments.find((item) => !approved && !blocked && item.status);
  const schedule = overview?.nextSchedule;
  const current = wallet?.currentClaim;
  // The current claim defines this cycle; history only applies when no claim is in progress.
  // 'claimed' (shared backend) and 'completed' (standalone backend) both mean assistance was received.
  const isDone = (status: string) => status === 'claimed' || status === 'completed';
  // Without a current claim, a finished claim counts when no other event is scheduled, or when it is for the
  // scheduled event itself (the schedule shown can be older than the release that closed it).
  const claimed = current
    ? isDone(current.status) ? current : undefined
    : wallet?.claims?.find((claim) => isDone(claim.status) && (!schedule || claim.distributionId === schedule.distributionId));
  const inProgress = current && ['pending', 'verified'].includes(current.status);
  const registered = !!beneficiary || !!overview;
  return [
    {
      label: t('Registered', 'Narehistro'),
      caption: registered ? t('Beneficiary account created', 'Nahimo ang beneficiary account') : t('Account not loaded', 'Wala ma-load ang account'),
      state: registered ? 'done' : 'current',
    },
    {
      label: t('Enrollment approved', 'Naaprobahan ang enrollment'),
      caption: approved
        ? approved.program.name
        : blocked
          ? `${blocked.program.name} · ${formatStatus(blocked.status)}`
          : pending
            ? `${pending.program.name} · ${formatStatus(pending.status)}`
            : t('No enrollment recorded yet', 'Wala pay enrollment nga narekord'),
      state: approved || claimed ? 'done' : blocked ? 'blocked' : pending ? 'current' : 'todo',
    },
    {
      label: t('Scheduled', 'Naka-iskedyul'),
      caption: schedule
        ? `${formatDate(schedule.date)} · ${formatTimeSlot(schedule.slotStart, schedule.slotEnd)}`
        : current
          ? formatDate(current.date)
          : t('Waiting for a published schedule', 'Naghulat sa gipatik nga iskedyul'),
      state: schedule || current || claimed ? 'done' : approved ? 'current' : 'todo',
    },
    {
      label: t('Claimed', 'Na-claim'),
      caption: claimed
        ? claimed.claimedAt
          ? formatDateTime(claimed.claimedAt)
          : formatClaimStatus(claimed.status, t, claimed.deliveryMode)
        : inProgress
          ? formatClaimStatus(current!.status, t, current!.deliveryMode)
          : t('Recorded by staff at the distribution', 'Irekord sa staff sa distribution'),
      state: claimed ? 'done' : inProgress || schedule ? 'current' : 'todo',
    },
  ];
}

function greeting(t: Translate) {
  const hour = new Date().getHours();
  if (hour < 12) return t('Good morning,', 'Maayong buntag,');
  if (hour < 18) return t('Good afternoon,', 'Maayong hapon,');
  return t('Good evening,', 'Maayong gabii,');
}

export function HomeScreen() {
  const {
    name,
    beneficiary,
    faceEnrolled,
    overview,
    overviewLoading,
    overviewError,
    refreshOverview,
    wallet,
    refreshWallet,
    notifications,
    documents,
    documentsLoading,
    refreshDocuments,
    refreshNotifications,
    refreshAccount,
    accessToken,
    t,
  } = useDemo();
  // Load saved documents once so Home can remind people who still need to upload an ID.
  useEffect(() => {
    if (accessToken && isLinked(beneficiary) && documents === null && !documentsLoading) void refreshDocuments();
  }, [accessToken, isLinked(beneficiary)]);
  // The registration request at the barangay office (hidden when that connection is not set up).
  const [officeLink, setOfficeLink] = useState<OfficeLink | null>(null);
  const lastOfficeStatus = useRef<string | null>(null);
  const checkOfficeLink = () => {
    if (!accessToken) return;
    void getOfficeLink(accessToken).then((link) => {
      setOfficeLink(link);
      // Shared staff backend: a newly linked or approved account loads its schedule, wallet and notices.
      if (link?.available && link.profile) void refreshAccount?.(link.profile);
      const status = link?.available ? link.status : null;
      // A staff decision is saved as a notification by the server while checking; show it right away,
      // including one made while the app was closed (seen on the first check).
      const decided = status === 'rejected' || status === 'linked';
      if (status !== lastOfficeStatus.current && (lastOfficeStatus.current !== null || decided)) void refreshNotifications?.();
      lastOfficeStatus.current = status;
    }, () => { /* Offline: keep what was shown. */ });
  };
  useEffect(checkOfficeLink, [accessToken]);
  usePullRefresh(checkOfficeLink);
  // Each time Home is opened again, pick up staff decisions (registration, program approved, schedule published,
  // a scanned QR pass or released assistance) and the notices staff sent.
  const lastRefresh = useRef(Date.now());
  const refreshDecisions = () => {
    if (!accessToken || Date.now() - lastRefresh.current < 30_000) return;
    lastRefresh.current = Date.now();
    void refreshOverview();
    if (isLinked(beneficiary)) {
      void refreshWallet();
      void refreshNotifications();
    }
    checkOfficeLink();
  };
  useFocusEffect(useCallback(refreshDecisions, [accessToken]));
  // Also when the app comes back from the background; the status is read then, never polled continuously.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') refreshDecisions(); });
    return () => subscription.remove();
  }, [accessToken]);
  const schedule = overview?.nextSchedule;
  const unread = notifications.some((notice) => !notice.readAt);
  const unreadCount = notifications.filter((notice) => !notice.readAt).length;
  const recent = notifications.slice(0, 2);
  const steps = claimProgress(t, beneficiary, overview, wallet);
  const doneCount = steps.filter((step) => step.state === 'done').length;
  // The step to act on: the current or blocked one, else the first not yet done (never the last step out of order).
  const nextStep = steps.find((step) => step.state === 'current' || step.state === 'blocked')
    ?? steps.find((step) => step.state !== 'done') ?? steps[steps.length - 1];
  const allDone = doneCount === steps.length;
  // Approved programs first, then pending, then the rest.
  const order = { approved: 0, pending: 1, blocked: 2 } as const;
  const programs = (overview?.enrollments ?? [])
    .map((enrollment) => {
      const info = programByCode(enrollment.program.code);
      const typedIn = !info || info.code === 'OTHER';
      return {
        id: enrollment.id,
        state: enrollmentState(enrollment.status),
        short: programShortName(enrollment.program.code, enrollment.program.name),
        // Up to five letters fit the square: "4Ps", "TUPAD", or initials such as "SP" for Social Pension.
        mark: (() => {
          const short = programShortName(enrollment.program.code, enrollment.program.name);
          return short.length <= 5 ? short : short.split(/[\s,-]+/).filter(Boolean).map((word) => word[0]).join('').slice(0, 4).toUpperCase();
        })(),
        name: typedIn ? enrollment.program.name : t(info.en, info.bs),
        about: typedIn ? enrollment.program.description : t(info.descEn, info.descBs),
      };
    })
    .sort((a, b) => order[a.state] - order[b.state]);

  // Things the beneficiary can still do to finish setting up, most important first.
  const todos: { key: string; title: string; subtitle: string; icon: typeof KeyRound; tone: 'amber' | 'primary' | 'accent'; onPress: () => void }[] = [];
  if (beneficiary && beneficiary.hasPassword === false) {
    todos.push({ key: 'password', icon: KeyRound, tone: 'amber', onPress: () => router.push('/account/password'),
      title: t('Set a password', 'Paghimo og password'),
      subtitle: t('Log in faster without waiting for a code.', 'Mas paspas nga pag-log in nga dili maghulat og code.') });
  }
  // On the shared staff backend the photo ID is part of the identity check below.
  if (!IS_SHARED_BACKEND && documents && !documents.some((item) => ['valid_id', 'senior_citizen_id', 'pwd_id'].includes(item.docType))) {
    todos.push({ key: 'id', icon: FileText, tone: 'accent', onPress: () => go('enrollment-documents'),
      title: t('Upload your valid ID', 'I-upload ang imong valid ID'),
      subtitle: t('Staff need it to review your enrollment.', 'Kinahanglan kini sa staff sa pagsusi sa enrollment.') });
  }
  if (officeLink?.available && officeLink.status !== 'linked') {
    const office = {
      none: { tone: 'accent' as const, title: t('Send your registration', 'Ipadala ang imong rehistro'),
        subtitle: t('Choose your barangay so its office can review you.', 'Pilia ang imong barangay aron masusi ka sa ilang opisina.') },
      pending: { tone: 'primary' as const, title: t('Registration: pending review', 'Rehistro: naghulat sa pagsusi'),
        subtitle: t('Your barangay office is checking your request.', 'Gisusi sa imong barangay office ang imong request.') },
      rejected: { tone: 'amber' as const, title: t('Registration: correction needed', 'Rehistro: kinahanglan og pagtul-id'),
        subtitle: t('Read the staff’s reason, then correct and resend.', 'Basaha ang rason sa staff, unya tul-ira ug ipadala pag-usab.') },
    }[officeLink.status];
    todos.push({ key: 'office', icon: Landmark, tone: office.tone, onPress: () => router.push(IS_SHARED_BACKEND ? '/requests' : '/office-link'), title: office.title, subtitle: office.subtitle });
  }
  if (IS_SHARED_BACKEND && isLinked(beneficiary) && beneficiary?.identityStatus !== 'APPROVED') {
    const waiting = beneficiary?.identityStatus === 'MATCHED';
    todos.push({ key: 'identity', icon: ScanFace, tone: beneficiary?.identityStatus === 'CORRECTION' ? 'amber' : 'primary', onPress: () => router.push('/identity'),
      title: waiting ? t('Identity: waiting for approval', 'Identity: naghulat sa pag-aprobar') : t('Verify your identity', 'I-verify ang imong identity'),
      subtitle: waiting
        ? t('An administrator is reviewing your ID.', 'Gisusi sa administrator ang imong ID.')
        : t('Photo ID and a selfie unlock your QR pass.', 'Ang photo ID ug selfie maoy moabli sa imong QR pass.') });
  }
  if (!faceEnrolled && !IS_SHARED_BACKEND) {
    todos.push({ key: 'face', icon: ScanFace, tone: 'primary', onPress: () => flow('consent'),
      title: t('Register your face', 'Irehistro ang imong nawong'),
      subtitle: t('Optional · faster identity check on claiming day.', 'Opsyonal · mas dali nga pag-verify sa adlaw sa claim.') });
  }

  return (
    <Page tabs header={false}>
      {/* 1. Who is signed in, alerts, and where their claim stands. */}
      <GradientCard style={{ gap: 16 }}>
        <View style={[styles.row, { justifyContent: 'space-between', gap: 8 }]}>
          <Txt variant="caption" style={{ color: '#D9E6FF', letterSpacing: 1.5 }}>GARANTIYAID</Txt>
          <View style={[styles.row, { gap: 8 }]}>
            <LanguageToggle light />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                unread
                  ? t('Open notifications, unread messages', 'Ablihi ang pahibalo, adunay wala pa mabasa')
                  : t('Open notifications', 'Ablihi ang pahibalo')
              }
              onPress={() => go('notifications')}
              style={({ pressed }) => [s.bell, pressed && { opacity: 0.8 }]}
            >
              <Bell size={22} color={c.onPrimary} />
              {unread && <View style={s.unreadDot} />}
            </Pressable>
          </View>
        </View>
        <View style={[styles.row, { gap: 12 }]}>
          <ProfileAvatar name={name} size={56} light verified={!!beneficiary?.isVerified} />
          <View style={{ flex: 1, gap: 4 }}>
            <Txt variant="small" style={{ color: '#D9E6FF' }}>{greeting(t)}</Txt>
            <Txt variant="heading" numberOfLines={2} style={{ color: c.onPrimary, fontSize: 20, lineHeight: 26 }}>{name}</Txt>
            {programs.length > 0 ? (
              <View style={s.programChips}>
                {programs.slice(0, 3).map((program) => {
                  const Icon = program.state === 'approved' ? CircleCheck : program.state === 'blocked' ? CircleAlert : Clock3;
                  return (
                    <Pressable
                      key={program.id}
                      accessibilityRole="button"
                      accessibilityHint={t('Opens your programs', 'Ablihan ang imong mga programa')}
                      onPress={() => go('programs')}
                      style={({ pressed }) => [s.programChip, program.state === 'approved' && s.programChipApproved, pressed && { opacity: 0.8 }]}
                    >
                      <Icon size={14} color={program.state === 'approved' ? c.navy : c.onPrimary} />
                      <Txt variant="small" numberOfLines={1} style={[s.programChipText, program.state === 'approved' && { color: c.navy }]}>
                        {program.state === 'approved'
                          ? t(`${program.short} beneficiary`, `Benepisyaryo sa ${program.short}`)
                          : program.state === 'blocked'
                            ? t(`${program.short} · not approved`, `${program.short} · wala maaprobahi`)
                            : t(`${program.short} · waiting for approval`, `${program.short} · naghulat sa pag-aprobar`)}
                      </Txt>
                    </Pressable>
                  );
                })}
              </View>
            ) : beneficiary ? (
              <View style={{ alignSelf: 'flex-start' }}>
                <Badge tone="light">
                  {overview ? t('No program recorded yet', 'Wala pay programa nga narekord')
                    : beneficiary.isVerified ? t('Verified beneficiary', 'Naverify nga benepisyaryo') : t('Verification pending', 'Naghulat sa verification')}
                </Badge>
              </View>
            ) : null}
          </View>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${t('Your next step', 'Imong sunod nga lakang')}: ${nextStep.label}. ${nextStep.caption ?? ''}`}
          onPress={() => go('claim-status')}
          style={({ pressed }) => [s.nextStep, pressed && { opacity: 0.85 }]}
        >
          <View style={[styles.row, { justifyContent: 'space-between' }]}>
            <Txt variant="caption" style={{ color: '#D9E6FF', letterSpacing: 1 }}>
              {allDone ? t('CLAIM COMPLETE', 'NAHUMAN ANG CLAIM') : t('YOUR NEXT STEP', 'IMONG SUNOD NGA LAKANG')}
            </Txt>
            <Txt variant="small" style={{ color: '#D9E6FF' }}>{t(`${doneCount} of ${steps.length} done`, `${doneCount} sa ${steps.length} nahuman`)}</Txt>
          </View>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            {steps.map((step) => (
              <View key={step.label} style={[s.heroBar, step.state === 'done' && { backgroundColor: c.onPrimary },
                step.state === 'current' && { backgroundColor: c.accent }, step.state === 'blocked' && { backgroundColor: '#FFB4BA' }]} />
            ))}
          </View>
          <View style={[styles.row, { gap: 10 }]}>
            <View style={{ flex: 1, gap: 2 }}>
              <Txt variant="label" style={{ color: c.onPrimary }}>{nextStep.label}</Txt>
              {nextStep.caption ? <Txt variant="small" numberOfLines={2} style={{ color: '#DFEAFF' }}>{nextStep.caption}</Txt> : null}
            </View>
            <ChevronRight size={20} color={c.onPrimary} />
          </View>
        </Pressable>
      </GradientCard>

      {/* 2. The programs this person belongs to. */}
      {programs.length > 0 && (
        <>
          <SectionHeader
            title={programs.length > 1 ? t('My programs', 'Akong mga programa') : t('My program', 'Akong programa')}
            action={t('Details', 'Detalye')}
            onAction={() => go('programs')}
          />
          <Card style={{ gap: 0, paddingVertical: 4 }}>
            {programs.map((program, index) => (
              <Pressable
                key={program.id}
                accessibilityRole="button"
                onPress={() => go('programs')}
                style={({ pressed }) => [s.programRow, index < programs.length - 1 && s.programRowDivider, pressed && { opacity: 0.85 }]}
              >
                <View style={[s.programMark, program.state === 'approved' ? s.programMarkApproved : program.state === 'blocked' ? s.programMarkBlocked : s.programMarkPending]}>
                  <Txt variant="label" numberOfLines={1} style={{ fontSize: program.mark.length <= 3 ? 15 : program.mark.length <= 4 ? 13 : 11, color: program.state === 'approved' ? c.greenInk : program.state === 'blocked' ? c.error : c.amber }}>
                    {program.mark}
                  </Txt>
                </View>
                <View style={{ flex: 1, gap: 3 }}>
                  <Txt variant="label">{program.name}</Txt>
                  {program.about ? <Txt variant="small" numberOfLines={2}>{program.about}</Txt> : null}
                  <View style={{ alignSelf: 'flex-start', marginTop: 2 }}>
                    <Badge tone={program.state === 'approved' ? 'success' : program.state === 'blocked' ? 'error' : 'warning'}>
                      {program.state === 'approved'
                        ? t('Approved beneficiary', 'Aprobado nga benepisyaryo')
                        : program.state === 'blocked'
                          ? t('Not approved · contact staff', 'Wala maaprobahi · kontaka ang staff')
                          : t('Staff are checking your membership', 'Gisusi sa staff ang imong pagkamiyembro')}
                    </Badge>
                  </View>
                </View>
                <ChevronRight size={20} color={c.subtle} />
              </Pressable>
            ))}
          </Card>
        </>
      )}

      {/* 3. Unfinished setup. */}
      {todos.length > 0 && (
        <>
          <SectionHeader title={t('To do', 'Buhaton')} />
          <Card style={{ gap: 0, paddingVertical: 4 }}>
            {todos.map((todo, index) => (
              <MenuRow key={todo.key} title={todo.title} subtitle={todo.subtitle} icon={todo.icon} tone={todo.tone}
                onPress={todo.onPress} last={index === todos.length - 1} />
            ))}
          </Card>
        </>
      )}

      {/* 3. The claim itself. */}
      <SectionHeader
        title={t('Upcoming claim', 'Umaabot nga claim')}
        action={schedule ? t('Details', 'Detalye') : undefined}
        onAction={() => go('schedule')}
      />
      {overviewLoading ? (
        <LoadingSkeleton label={t('Loading your schedule…', 'Nag-load sa imong iskedyul…')} />
      ) : overviewError ? (
        <>
          <Notice tone="error">
            {t('Your enrollment and schedule could not be loaded.', 'Wala ma-load ang imong enrollment ug iskedyul.')}
          </Notice>
          <Button variant="outline" onPress={() => void refreshOverview()}>
            {t('Try again', 'Sulayi pag-usab')}
          </Button>
        </>
      ) : schedule ? (
        <Card style={{ gap: 16, borderColor: c.primaryTint }}>
          <View style={[styles.row, { alignItems: 'flex-start' }]}>
            <View style={s.dateBlock}>
              <Txt variant="small" style={{ color: c.primary, fontFamily: fonts.semibold, fontSize: 12 }}>
                {new Intl.DateTimeFormat('en-PH', { month: 'short', timeZone: 'UTC' })
                  .format(new Date(`${schedule.date}T00:00:00Z`))
                  .toUpperCase()}
              </Txt>
              <Txt variant="heading" style={{ color: c.primary, fontSize: 24, lineHeight: 28 }}>
                {schedule.date.slice(8, 10)}
              </Txt>
            </View>
            <View style={{ flex: 1, gap: 4 }}>
              <Txt variant="label" numberOfLines={2}>
                {schedule.program.name}
              </Txt>
              <Txt variant="small">{formatDate(schedule.date)}</Txt>
              <Badge tone="info">{formatStatus(schedule.status)}</Badge>
            </View>
          </View>
          <View style={s.scheduleFacts}>
            <View style={[styles.row, { gap: 10 }]}>
              <Clock3 size={18} color={c.primary} />
              <Txt variant="small" style={{ color: c.text, flex: 1 }}>
                {formatTimeSlot(schedule.slotStart, schedule.slotEnd)}
              </Txt>
            </View>
            <View style={[styles.row, { gap: 10 }]}>
              <MapPin size={18} color={c.primary} />
              <Txt variant="small" style={{ color: c.text, flex: 1 }}>
                {schedule.location}
              </Txt>
            </View>
          </View>
          <View style={s.queuePanel}>
            <View style={{ gap: 2 }}>
              <Txt variant="caption" style={{ color: c.primary }}>
                {t('QUEUE NUMBER', 'NUMERO SA PILA')}
              </Txt>
              <Txt variant="number" style={{ color: c.navy }}>
                {formatQueueNumber(schedule.queueNumber)}
              </Txt>
            </View>
            <View style={s.queueIcon}><QrCode size={30} color={c.primary} /></View>
          </View>
          <Button icon={QrCode} onPress={() => go('qr-pass')}>
            {t('View my QR pass', 'Tan-awa akong QR pass')}
          </Button>
        </Card>
      ) : (
        <EmptyState
          icon={CalendarDays}
          title={t('No claiming schedule yet', 'Wala pay iskedyul sa claim')}
          body={t(
            'Your next schedule appears here once staff publish it for your approved program.',
            'Makita dinhi ang imong sunod nga iskedyul kon i-publish na sa staff alang sa imong aprobado nga programa.',
          )}
        >
          <Button variant="ghost" loading={overviewLoading} onPress={() => void refreshOverview()}>
            {t('Refresh schedule', 'I-refresh ang iskedyul')}
          </Button>
        </EmptyState>
      )}

      {/* 4. Everything else the beneficiary can open. */}
      <SectionHeader title={t('Services', 'Mga serbisyo')} />
      <View style={s.grid}>
        <QuickAction style={s.gridItem} label={t('QR claim pass', 'QR claim pass')} icon={QrCode} onPress={() => go('qr-pass')} />
        <QuickAction style={s.gridItem} label={t('Schedule', 'Iskedyul')} icon={CalendarDays} tone="accent" onPress={() => go('schedule')} />
        <QuickAction style={s.gridItem} label={t('Claim status', 'Kahimtang sa claim')} icon={ListChecks} tone="green" onPress={() => go('claim-status')} />
        <QuickAction style={s.gridItem} label={t('My programs', 'Akong programa')} icon={BookOpen} tone="navy" onPress={() => go('programs')} />
        <QuickAction style={s.gridItem} label={t('Documents', 'Mga dokumento')} icon={FileText} tone="accent" onPress={() => go('enrollment-documents')} />
        {IS_SHARED_BACKEND
          ? <QuickAction style={s.gridItem} label={t('My requests', 'Akong mga request')} icon={Landmark} tone="primary" onPress={() => router.push('/requests')} />
          : <QuickAction style={s.gridItem} label={t('Scan QR', 'I-scan ang QR')} icon={ScanLine} tone="primary" onPress={() => router.push('/scan')} />}
      </View>

      {wallet ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('Open wallet records', 'Ablihi ang wallet records')}
          onPress={() => router.navigate('/(tabs)/wallet')}
        >
          <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <IconCircle icon={WalletIcon} size={46} square />
            <View style={{ flex: 1, gap: 2 }}>
              <Txt variant="small">{t('Recorded wallet balance', 'Narekord nga balanse sa wallet')}</Txt>
              <Txt variant="heading" style={{ color: c.navy }}>
                {wallet.wallet ? peso(wallet.wallet.balance) : t('No wallet account yet', 'Wala pay wallet account')}
              </Txt>
              <Txt variant="small" style={{ fontSize: 12 }}>
                {t('Simulation only · records assistance, no transfers', 'Simulation lamang · rekord sa ayuda, walay pagbalhin')}
              </Txt>
            </View>
            <ChevronRight size={20} color={c.subtle} />
          </Card>
        </Pressable>
      ) : null}

      {/* 5. Latest messages, then help. */}
      {recent.length > 0 && (
        <>
          <SectionHeader
            title={unreadCount ? t(`Notifications · ${unreadCount} new`, `Mga pahibalo · ${unreadCount} bag-o`) : t('Notifications', 'Mga pahibalo')}
            action={t('See all', 'Tan-awa tanan')}
            onAction={() => go('notifications')}
          />
          {recent.map((notice) => (
            <NotificationCard
              key={notice.id}
              icon={notice.notificationType === 'claim' ? CircleCheck : notice.notificationType === 'schedule' ? CalendarDays : Bell}
              tone={notice.notificationType === 'claim' ? 'green' : notice.notificationType === 'reminder' ? 'amber' : 'primary'}
              title={t(notice.title, notice.titleBs ?? notice.title)}
              message={t(notice.message, notice.messageBs ?? notice.message)}
              time={notice.sentAt ? formatDateTime(notice.sentAt) : ''}
              unread={!notice.readAt}
              accessibilityLabel={`${t(notice.title, notice.titleBs ?? notice.title)}. ${notice.readAt ? t('Read', 'Nabasa na') : t('Unread', 'Wala pa mabasa')}`}
              onPress={() => go('notification-details', { id: notice.id })}
            />
          ))}
        </>
      )}

      <Pressable accessibilityRole="button" onPress={() => router.navigate('/(tabs)/help')}>
        <GradientCard from={c.primary} to={c.navy} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 18 }}>
          <View style={s.botBubble}>
            <Bot size={26} color={c.primary} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Txt variant="label" style={{ color: c.onPrimary }}>
              {t('Need help?', 'Kinahanglan og tabang?')}
            </Txt>
            <Txt variant="small" style={{ color: '#E6F1FF' }}>
              {t('Ask the GarantiyAid assistant or talk to staff.', 'Pangutana sa GarantiyAid assistant o pakigsulti sa staff.')}
            </Txt>
          </View>
          <ChevronRight size={20} color={c.onPrimary} />
        </GradientCard>
      </Pressable>
    </Page>
  );
}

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
      <Notice>
        {entry.type === 'simulated_gcash_payout'
          ? t('Simulation · No real funds transferred. This is a simulated GCash payout of your assistance credit.',
            'Simulation · Walay tinuod nga kuwarta nga gibalhin. Kini usa ka simulated GCash payout sa imong credit sa ayuda.')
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

export function WalletScreen() {
  const { wallet, walletLoading, walletError, refreshWallet, refreshOverview, beneficiary, t } = useDemo();
  const [selected, setSelected] = useState<WalletTransaction | null>(null);
  // Claim records exist only once the office links the account; before that the server refuses them.
  const linked = isLinked(beneficiary);
  // The barangay office server lists what its mobile API allows besides reading the wallet.
  const canCreateWallet = !IS_SHARED_BACKEND || !!wallet?.capabilities?.includes('create_wallet');
  const canTransfer = !IS_SHARED_BACKEND || !!wallet?.capabilities?.includes('transfer');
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
  const claims = (wallet?.claims ?? []).filter(claim => claim.id !== currentClaim?.id);
  const aid = assistanceSummary(wallet);
  const openPayout = (step: 'request' | 'status' | 'receipt', claimId: string) =>
    router.push({ pathname: '/payout/[step]', params: { step, claimId } });
  // A payout entry in the history opens its payout receipt; other entries open the ledger receipt.
  const openEntry = (entry: WalletTransaction) => {
    if (entry.type === 'simulated_gcash_payout' && entry.claimId) openPayout('receipt', entry.claimId);
    else setSelected(entry);
  };
  return (
    <Page tabs title={t('My Assistance', 'Akong Ayuda')} back={false}>
      {!linked ? (
        <>
          <Notice>
            {t('Your claim records and QR claim pass appear after your barangay office links your registration.',
              'Makita ang imong claim records ug QR claim pass human i-link sa imong barangay office ang imong rehistro.')}
          </Notice>
          <Button icon={Landmark} onPress={() => router.push(IS_SHARED_BACKEND ? '/requests' : '/office-link')}>
            {t('Open registration status', 'Ablihi ang status sa rehistro')}
          </Button>
          <Button variant="outline" icon={QrCode} onPress={() => go('qr-pass')}>{t('QR claim pass', 'QR claim pass')}</Button>
        </>
      ) : walletLoading && !wallet ? (
        <LoadingSkeleton label={t('Loading wallet records…', 'Nag-load sa wallet records…')} />
      ) : walletError ? (
        <>
          <Notice tone="error">
            {t('Your claim and wallet records could not be loaded.', 'Wala ma-load ang imong claim ug wallet records.')}
          </Notice>
          <Button variant="outline" onPress={() => void refreshWallet()}>
            {t('Try again', 'Sulayi pag-usab')}
          </Button>
        </>
      ) : (
        <>
          <GradientCard>
            <View style={[styles.row, { justifyContent: 'space-between' }]}>
              <Txt variant="caption" style={{ color: '#D2E5FC' }}>
                {aid.payoutsSupported || IS_SHARED_BACKEND ? t('AVAILABLE FOR PAYOUT', 'MAKUHA PARA SA PAYOUT') : t('RECORDED BALANCE', 'NAREKORD NGA BALANSE')}
              </Txt>
              <WalletIcon size={22} color="#D2E5FC" />
            </View>
            <Txt variant="number" style={{ color: c.onPrimary, fontSize: 38 }}>
              {peso(aid.available ?? 0)}
            </Txt>
            {!wallet?.wallet && (
              <Txt variant="small" style={{ color: '#D9E6FF' }}>{t('No credit posted yet', 'Wala pay narekord nga credit')}</Txt>
            )}
            {aid.program ? (
              <View style={{ gap: 2 }}>
                <Txt variant="label" style={{ color: c.onPrimary }}>{aid.program}</Txt>
                {aid.approvedAmount !== null && (
                  <Txt variant="small" style={{ color: '#D9E6FF' }}>{t('Approved amount', 'Naaprubahan nga kantidad')}: {peso(aid.approvedAmount)}</Txt>
                )}
              </View>
            ) : null}
            {wallet?.wallet?.reservedPayoutAmount ? (
              <Txt variant="small" style={{ color: '#D9E6FF' }}>
                {t('Waiting for payout', 'Naghulat sa payout')}: {peso(wallet.wallet.reservedPayoutAmount)}
              </Txt>
            ) : null}
            {wallet?.wallet?.walletNumber ? (
              <Txt selectable variant="label" style={{ color: '#D9E6FF', letterSpacing: 0.5 }}>
                {t('Wallet no.', 'Wallet no.')} {wallet.wallet.walletNumber}
              </Txt>
            ) : null}
            <Badge tone="light">{t('Simulation only · no real funds', 'Simulation lamang · walay tinuod nga kuwarta')}</Badge>
            {/* The barangay office system offers wallet creation and transfers once its server says so. */}
            {wallet && !wallet.wallet && canCreateWallet ? (
              <Button variant="white" icon={Plus} onPress={() => router.push('/wallet-action/create')}>
                {t('Create wallet', 'Paghimo og wallet')}
              </Button>
            ) : null}
          </GradientCard>
          <NextAidAction aid={aid} t={t} openPayout={openPayout} />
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
            {/* On the office system My QR claim pass is on the next-step card above. */}
            {(!IS_SHARED_BACKEND || wallet?.wallet?.walletNumber) && (
              <QuickAction style={s.gridItem} label={t('My wallet QR', 'Akong wallet QR')} icon={QrCode} tone="navy"
                disabled={!wallet?.wallet?.walletNumber} onPress={() => router.push('/wallet-action/qr')} />
            )}
            {/* Wallet QR scanning, for sending transfers: older office-system APKs have no barcode scanner. */}
            {(!IS_SHARED_BACKEND || (canTransfer && BARCODE_SCANNER)) && <QuickAction style={s.gridItem} label={t('Scan QR', 'I-scan ang QR')} icon={ScanLine} tone="primary" onPress={() => router.push('/scan')} />}
            <QuickAction style={s.gridItem} label={t('Claim status', 'Kahimtang sa claim')} icon={ListChecks} tone="green" onPress={() => go('claim-status')} />
          </View>
          <Notice>
            {aid.payoutsSupported || (IS_SHARED_BACKEND && !canTransfer)
              ? t(
                  'Simulation · No real funds transferred. Staff verify your claim with the QR pass, the credit is posted here, and you can then ask for a simulated GCash payout.',
                  'Simulation · Walay tinuod nga kuwarta nga gibalhin. Ang staff mo-verify sa imong claim gamit ang QR pass, makita dinhi ang credit, ug dayon makapangayo ka og simulated GCash payout.',
                )
              : wallet?.wallet?.walletNumber
              ? t(
                  'Credits and transfers here are simulated for demonstration. No real money is held or moved. Released assistance appears in your claim history.',
                  'Ang credit ug pagbalhin dinhi kay simulated alang sa demonstration. Walay tinuod nga kuwarta nga matipig o mabalhin. Ang nadawat nga ayuda makita sa kasaysayan sa claim.',
                )
              : canTransfer && IS_SHARED_BACKEND ? t(
                  'Create your wallet to receive credits from verified claims and to send simulated transfers.',
                  'Paghimo og wallet aron makadawat og credit gikan sa na-verify nga claim ug makapadala og simulated transfer.',
                ) : t(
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
                <Txt variant="small">
                  {t(
                    'Authorized staff will record the result after checking your claim pass.',
                    'Ang awtorisadong staff maoy morekord sa resulta human susihon ang imong claim pass.',
                  )}
                </Txt>
              )}
            </Card>
          ) : (
            <Notice>
              {t('No upcoming claim is assigned to your account.', 'Walay umaabot nga claim nga gi-assign sa imong account.')}
            </Notice>
          )}
        </>
      )}
      {linked && !walletError && (
        <Button variant="ghost" loading={walletLoading} onPress={() => void refreshWallet()}>
          {t('Refresh records', 'I-refresh ang records')}
        </Button>
      )}
      {linked && !walletError && (!walletLoading || !!wallet) && (
        <>
          <SectionHeader title={t('Claim history', 'Kasaysayan sa claim')} />
          {claims.length ? claims.map(claim => <Card key={claim.id}>
            <View style={[styles.row, { justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }]}>
              <Txt variant="label" style={{ flexShrink: 1 }}>{claim.program.name}</Txt>
              <Badge tone={claimTone(claim)}>{formatClaimStatus(claim.status, t, claim.deliveryMode)}</Badge>
            </View>
            <DetailRow label={t('Schedule', 'Iskedyul')} value={formatDate(claim.date)} />
            <DetailRow label={t('Recorded value', 'Narekord nga kantidad')} value={peso(claim.amount)} />
            <ClaimReleaseDetails claim={claim} />
            {claim.payout ? (
              <Pressable accessibilityRole="button" onPress={() => openPayout(payoutState(claim.payout!) === 'completed' ? 'receipt' : 'status', claim.id)}
                style={[styles.row, { justifyContent: 'space-between', gap: 8 }]}>
                <Txt variant="small">{t('GCash payout', 'GCash payout')} · {claim.payout.maskedDestination}</Txt>
                <Badge tone={payoutStateTone(payoutState(claim.payout))}>{payoutStateLabel(payoutState(claim.payout), t)}</Badge>
              </Pressable>
            ) : null}
          </Card>) : <Notice>{t('No earlier claim records yet.', 'Wala pay miaging claim records.')}</Notice>}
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
                  onPress={() => openEntry(entry)}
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

/** The one thing to do next with the aid, from the saved records: verify, wait, request, follow or view the payout. */
function NextAidAction({ aid, t, openPayout }: {
  aid: ReturnType<typeof assistanceSummary>;
  t: Translate;
  openPayout: (step: 'request' | 'status' | 'receipt', claimId: string) => void;
}) {
  const next = aid.next;
  const qr = <Button variant={next.kind === 'qr-pass' ? 'primary' : 'outline'} icon={QrCode} onPress={() => go('qr-pass')}>{t('My QR claim pass', 'Akong QR claim pass')}</Button>;
  const state = aid.payout ? payoutState(aid.payout) : null;
  const content = {
    'qr-pass': { title: t('Next: show your QR claim pass', 'Sunod: ipakita ang imong QR claim pass'),
      body: t('Staff scan it at the distribution to verify your claim. Your credit is posted here after verification.',
        'Iscan kini sa staff sa distribution aron ma-verify ang imong claim. Makita dinhi ang imong credit human sa verification.') },
    'wait-credit': { title: t('Verified · waiting for the credit', 'Na-verify · naghulat sa credit'),
      body: t('Staff verified your claim. The credit appears here once DSWD records it.', 'Na-verify sa staff ang imong claim. Makita dinhi ang credit inig rekord sa DSWD.') },
    'request-payout': { title: t('Your credit is posted', 'Narekord na ang imong credit'),
      body: t('Ask for a simulated payout to your own GCash number. DSWD approves it from the web app.',
        'Pangayo og simulated payout sa imong kaugalingong GCash number. Ang DSWD ang mo-apruba gikan sa web app.') },
    'payout-status': { title: t('Your payout request', 'Imong hangyo sa payout'),
      body: t('Your payout request is saved. Follow it here; you get a notice when it completes.',
        'Natipig ang imong hangyo sa payout. Sundi kini dinhi; makadawat ka og pahibalo inig kompleto.') },
    'payout-failed': { title: t('Your payout request', 'Imong hangyo sa payout'),
      body: t('Your assistance is still recorded. Open the payout status or talk to staff.', 'Narekord gihapon ang imong ayuda. Ablihi ang kahimtang sa payout o pakigsulti sa staff.') },
    'payout-receipt': { title: t('Your payout', 'Imong payout'),
      body: t('Your receipt shows the program, amount, masked number, date and reference.', 'Ang imong resibo nagpakita sa programa, kantidad, masked nga numero, petsa ug reperensya.') },
    none: { title: t('No assistance assigned yet', 'Wala pay ayuda nga gi-assign'),
      body: t('Your aid appears here when the office approves a program and assigns a claiming schedule.',
        'Makita dinhi ang imong ayuda inig apruba sa opisina og programa ug pag-assign og iskedyul.') },
  }[next.kind];
  return (
    <Card style={{ gap: 12 }}>
      <View style={[styles.row, { justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }]}>
        <Txt variant="label" style={{ flexShrink: 1 }}>{content.title}</Txt>
        {state && <Badge tone={payoutStateTone(state)}>{payoutStateLabel(state, t)}</Badge>}
      </View>
      <Txt variant="small">{content.body}</Txt>
      {next.kind === 'request-payout' && <Button icon={Send} onPress={() => openPayout('request', next.claimId)}>{t('Request simulated payout', 'Pangayo og simulated payout')}</Button>}
      {(next.kind === 'payout-status' || next.kind === 'payout-failed') && <Button icon={Clock3} onPress={() => openPayout('status', next.claimId)}>{t('View payout status', 'Tan-awa ang kahimtang sa payout')}</Button>}
      {next.kind === 'payout-receipt' && <Button icon={ReceiptIcon} onPress={() => openPayout('receipt', next.claimId)}>{t('View payout receipt', 'Tan-awa ang resibo sa payout')}</Button>}
      {qr}
    </Card>
  );
}

export function ProfileScreen() {
  const { name, phone, beneficiary, accessToken, t, reset } = useDemo();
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
      setLogoutError(
        error instanceof ApiRequestError
          ? error.message
          : t('Could not log out. Try again.', 'Wala maka-log out. Sulayi pag-usab.'),
      );
    } finally {
      setLogoutLoading(false);
    }
  };
  return (
    <Page tabs title={t('My Profile', 'Akong Profile')} back={false}>
      <Card style={{ alignItems: 'center', gap: 10, paddingVertical: 24 }}>
        <ProfileAvatar name={name} size={88} verified={!!beneficiary?.isVerified} />
        <Txt variant="heading" style={{ textAlign: 'center' }}>{name}</Txt>
        <Txt variant="small">{t('Beneficiary', 'Benepisyaryo')} · {beneficiary?.contactNumber ?? `+63${phone}`}</Txt>
        <Badge center tone={beneficiary?.isVerified ? 'success' : 'warning'}>
          {beneficiary?.isVerified
            ? t('Verified account', 'Naverify nga account')
            : t('Verification pending', 'Naghulat sa verification')}
        </Badge>
        <Button variant="ghost" icon={UserRound} onPress={() => go('edit-profile')} style={{ alignSelf: 'stretch' }}>
          {t('Edit profile', 'Usba ang profile')}
        </Button>
      </Card>
      {beneficiary ? (
        <Card>
          <DetailRow icon={MapPin} label={t('Saved address', 'Natipig nga adres')} value={beneficiary.address} />
          <DetailRow
            icon={ShieldCheck}
            label={t('Account status', 'Kahimtang sa account')}
            value={beneficiary.status.charAt(0).toUpperCase() + beneficiary.status.slice(1)}
          />
        </Card>
      ) : null}
      <Card style={{ paddingVertical: 12, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <IconCircle icon={Languages} size={40} square tone="accent" />
        <Txt variant="label" style={{ flex: 1 }}>{t('Language', 'Pinulongan')}</Txt>
        <LanguageToggle full />
      </Card>
      <SectionHeader title={t('Account', 'Account')} />
      <Card style={{ gap: 0, paddingVertical: 4 }}>
        <MenuRow title={t('Personal information', 'Personal nga impormasyon')} subtitle={t('Names and address', 'Ngalan ug adres')} icon={UserRound} onPress={() => go('edit-profile')} />
        {!IS_SHARED_BACKEND && <MenuRow title={t('Email address', 'Email address')} subtitle={beneficiary?.email ?? t('Add and verify', 'Idugang ug i-verify')} icon={Mail} tone="accent" onPress={() => router.push('/account/email')} />}
        {<MenuRow title={t('Change password', 'Usba ang password')} subtitle={beneficiary?.hasPassword ? t('Sign-in security', 'Seguridad sa pagsulod') : t('Set a password', 'Paghimo og password')} icon={KeyRound} onPress={() => router.push('/account/password')} />}
        <MenuRow title={t('Registration status', 'Status sa rehistro')} subtitle={t('Your request at the barangay office', 'Imong request sa barangay office')} icon={Landmark} tone="navy" onPress={() => router.push('/office-link')} />
        {IS_SHARED_BACKEND && <MenuRow title={t('My requests', 'Akong mga request')} subtitle={t('Registration and burial assistance', 'Rehistro ug burial assistance')} icon={FileText} tone="accent" onPress={() => router.push('/requests')} />}
        {!IS_SHARED_BACKEND && <MenuRow title={t('Face login', 'Face login')} subtitle={t('Log in with your face on this phone', 'Log in gamit ang nawong niini nga phone')} icon={ScanFace} tone="accent" onPress={() => router.push('/face-login-settings')} />}
        <MenuRow title={t('Notification settings', 'Mga setting sa pahibalo')} icon={Bell} tone="amber" onPress={() => go('notification-settings')} />
        <MenuRow title={t('Security & Privacy', 'Seguridad ug Privacy')} icon={ShieldCheck} tone="green" onPress={() => go('security-privacy')} last />
      </Card>
      <SectionHeader title={t('Assistance', 'Ayuda')} />
      <Card style={{ gap: 0, paddingVertical: 4 }}>
        <MenuRow title={t('My programs', 'Akong mga programa')} icon={BookOpen} tone="navy" onPress={() => go('programs')} />
        <MenuRow title={t('Enrollment status', 'Kahimtang sa enrollment')} icon={FileText} onPress={() => go('enrollment-status')} />
        <MenuRow title={t('Enrollment documents', 'Mga dokumento sa enrollment')} icon={FileText} tone="accent" onPress={() => go('enrollment-documents')} />
        <MenuRow title={t('Claim status', 'Kahimtang sa claim')} icon={ListChecks} tone="green" onPress={() => go('claim-status')} last />
      </Card>
      <BiometricSummary />
      {logoutError ? <Notice tone="error">{logoutError}</Notice> : null}
      <Button variant="outline" icon={LogOut} onPress={() => { setLogoutError(''); setConfirming(true); }}>
        {t('Log out', 'Log out')}
      </Button>
      <View style={[styles.row, { justifyContent: 'center', gap: 6 }]}>
        <Info size={14} color={c.subtle} />
        <Txt variant="small" style={{ color: c.subtle }}>GarantiyAid · {t('Capstone prototype', 'Capstone prototype')}</Txt>
      </View>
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
