import React, { useCallback, useEffect, useRef } from 'react';
import { AppState, Pressable, StyleSheet, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import {
  Bell,
  BookOpen,
  CalendarDays,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  Clock3,
  KeyRound,
  Landmark,
  QrCode,
  RefreshCw,
  ScanFace,
  ShieldCheck,
  Wallet as WalletIcon,
} from 'lucide-react-native';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  go,
  GradientCard,
  IconCircle,
  LanguageToggle,
  LoadingSkeleton,
  MenuRow,
  NotificationCard,
  Page,
  ProfileAvatar,
  QuickAction,
  SectionHeader,
  Txt,
  usePullRefresh,
} from '../components';
import { useAccountStatus, useDemo } from '../state';
import { IS_SHARED_BACKEND } from '../api';
import {
  accountStatusText,
  canUseQrPass,
  canUseRecord,
  type AccountStatus,
} from '../account-state';
import { assistanceSummary, pickupNotice } from '../assistance';
import { PickupCard } from './pickup';
import { formatDate, formatDateTime, formatQueueNumber, formatTimeSlot } from '../format';
import { enrollmentState, programByCode, programShortName } from '../programs';
import { applicationGuide, faceProfileSaved, faceSetupGuide, identityGuide, pickupNeedsFace, registrationGuide } from '../status-guide';
import { claimProgressSteps } from '../claim-progress';
import type { ProgramEnrollment } from '../api';
import { colors as c, fonts, radius } from '../theme';

type Translate = (en: string, bs: string) => string;

function greeting(t: Translate) {
  const hour = new Date().getHours();
  if (hour < 12) return t('Good morning', 'Maayong buntag');
  if (hour < 18) return t('Good afternoon', 'Maayong hapon');
  return t('Good evening', 'Maayong gabii');
}

/**
 * The one card that says where the account stands and what to do next. Linked and verified accounts get a short
 * confirmation line; every other state gets its explanation and its single action.
 */
export function AccountStatusCard({ status, compact = false }: { status: AccountStatus; compact?: boolean }) {
  const { t, refreshAccountStatus } = useDemo();
  const text = accountStatusText(status, t);
  if (status.kind === 'loading') return <LoadingSkeleton label={text.title} lines={2} />;
  const verified = status.kind === 'linked' && status.identity === 'approved' && status.recordActive;
  if (verified && compact) {
    return (
      <View style={s.verified} accessibilityRole="text">
        <ShieldCheck size={18} color={c.greenInk} />
        <Txt variant="small" style={{ color: c.greenInk, fontFamily: fonts.semibold, flex: 1 }}>{text.title}</Txt>
      </View>
    );
  }
  const icon = status.kind === 'unavailable' ? CircleAlert : status.kind === 'pending' ? Clock3 : status.kind === 'linked'
    ? (verified ? ShieldCheck : ScanFace) : Landmark;
  const tone = text.tone === 'success' ? 'green' : text.tone === 'error' ? 'error' : text.tone === 'warning' ? 'amber' : 'primary';
  const action = (() => {
    switch (status.kind) {
      case 'unavailable': return { label: t('Try again', 'Sulayi pag-usab'), onPress: () => void refreshAccountStatus(), icon: RefreshCw, variant: 'outline' as const };
      case 'not_linked': return { label: t('Link my account', 'I-link ang akong account'), onPress: () => router.push('/requests/registration'), icon: Landmark };
      case 'pending': return { label: t('View request status', 'Tan-awa ang status sa request'), onPress: () => router.push('/requests'), icon: Clock3, variant: 'outline' as const };
      case 'correction': return { label: t('Fix and resubmit', 'Tul-ira ug ipadala pag-usab'), onPress: () => router.push('/requests/registration'), icon: Landmark };
      case 'recovery': return { label: t('Get account help', 'Pangayo og tabang sa account'), onPress: () => router.push('/account-recovery'), icon: CircleHelp };
      case 'linked': return verified || !status.recordActive ? null
        : status.identity === 'review' ? null
        : { label: t('Verify my identity', 'I-verify ang akong identity'), onPress: () => router.push('/identity'), icon: ScanFace };
    }
  })();
  return (
    <Card style={{ gap: 12 }}>
      <View style={[s.row, { alignItems: 'flex-start' }]}>
        <IconCircle icon={icon} tone={tone} size={44} square />
        <View style={{ flex: 1, gap: 4 }}>
          <Txt variant="label" accessibilityRole="header">{text.title}</Txt>
          {text.body ? <Txt variant="small">{text.body}</Txt> : null}
        </View>
      </View>
      {status.kind === 'correction' && status.note ? (
        <View style={s.note}><Txt variant="small" style={{ color: c.amber }}>{t('Staff note', 'Nota sa staff')}: {status.note}</Txt></View>
      ) : null}
      {action ? <Button variant={action.variant ?? 'primary'} icon={action.icon} onPress={action.onPress}>{action.label}</Button> : null}
    </Card>
  );
}

/** A program as Home shows it: a short mark, its name and description, and its saved status. */
function programView(enrollment: ProgramEnrollment, t: Translate) {
  const info = programByCode(enrollment.program.code);
  const typedIn = !info || info.code === 'OTHER';
  const short = programShortName(enrollment.program.code, enrollment.program.name);
  return {
    id: enrollment.id,
    state: enrollmentState(enrollment.status),
    short,
    // Up to five letters fit the square: "4Ps", "TUPAD", or initials such as "SP" for Social Pension.
    mark: short.length <= 5 ? short : short.split(/[\s,-]+/).filter(Boolean).map((word) => word[0]).join('').slice(0, 4).toUpperCase(),
    name: typedIn ? enrollment.program.name : t(info.en, info.bs),
    about: typedIn ? (enrollment.program as { description?: string | null }).description ?? null : t(info.descEn, info.descBs),
    guide: applicationGuide(enrollment, true, t),
  };
}

export function HomeScreen() {
  const {
    name, beneficiary, overview, overviewLoading, overviewError, refreshOverview, wallet, refreshWallet,
    notifications, refreshNotifications, refreshAccountStatus, refreshAll, accessToken, biometrics, refreshBiometrics, t,
  } = useDemo();
  const status = useAccountStatus();
  const linked = canUseRecord(status);
  const aid = assistanceSummary(wallet);

  // Staff decisions (link, identity, programs, schedules, claims) are read when Home is opened again, at most every
  // 30 seconds, and when the app comes back to the front. Pull down reads everything at once.
  const lastRead = useRef(0);
  const read = useRef(() => {});
  read.current = () => {
    if (!accessToken || Date.now() - lastRead.current < 30_000) return;
    lastRead.current = Date.now();
    void refreshAccountStatus();
    if (linked) { void refreshOverview(); void refreshWallet(); void refreshNotifications(); void refreshBiometrics(); }
  };
  useFocusEffect(useCallback(() => { read.current(); }, []));
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') read.current(); });
    return () => subscription.remove();
  }, []);
  usePullRefresh(refreshAll);

  const unread = notifications.filter((notice) => !notice.readAt).length;
  const recent = notifications.slice(0, 2);
  // The next pickup (physical cash or goods) on pickup servers; otherwise the next published schedule.
  const nextPickup = [...aid.cash, ...aid.goods].sort((a, b) => a.slotStart.localeCompare(b.slotStart))[0] ?? null;
  const schedule = !aid.supported ? overview?.nextSchedule ?? null : null;
  const qrPickups = (wallet?.pickups ?? []).filter((pickup) => pickup.canShowQr);
  const openQr = () => qrPickups.length > 1 ? router.navigate('/(tabs)/wallet')
    : qrPickups.length === 1 ? go('qr-pass', { distributionId: qrPickups[0].distributionId }) : go('qr-pass');

  // Approved programs first, then those under review, then the rest; only saved enrollments, never a guess.
  const order = { approved: 0, pending: 1, blocked: 2 } as const;
  const programList = linked ? (overview?.enrollments ?? []).map((item) => programView(item, t)).sort((a, b) => order[a.state] - order[b.state]) : [];
  const verified = status.kind === 'linked' && status.identity === 'approved' && status.recordActive;
  // Where the claim stands, as steps: link, program, schedule, claim.
  const steps = claimProgressSteps(t, beneficiary, overview, wallet, status);
  const doneCount = steps.filter((step) => step.state === 'done').length;
  const nextStep = steps.find((step) => step.state === 'current' || step.state === 'blocked')
    ?? steps.find((step) => step.state !== 'done') ?? steps[steps.length - 1];
  const allDone = steps.length > 0 && doneCount === steps.length;

  // Things only the beneficiary (or, while waiting, the named office role) can move forward, most important first.
  const todos: { key: string; title: string; subtitle: string; icon: typeof KeyRound; tone: 'amber' | 'primary' | 'accent' | 'green'; onPress: () => void }[] = [];
  if (status.kind === 'linked' && status.identity !== 'approved') {
    const guide = identityGuide(beneficiary?.identityStatus, t);
    todos.push({ key: 'identity', icon: ScanFace, tone: guide.yourTurn ? 'amber' : 'primary', onPress: () => router.push('/identity'),
      title: guide.yourTurn ? t('Verify your identity', 'I-verify ang imong identity') : guide.status,
      subtitle: `${t('Next step', 'Sunod nga lakang')}: ${guide.yourTurn ? t('you', 'ikaw') : guide.actor}. ${!guide.yourTurn ? t('Nothing to send.', 'Wala kay ipadala.')
        : faceProfileSaved(biometrics) ? t('Your face setup for pickup is done; this is a separate check. A photo ID and a live selfie, approved by the Admin, unlock your QR pass.',
          'Human na ang imong face setup para sa pickup; lahi kini nga pagsusi. Ang photo ID ug live selfie, nga aprobahan sa Admin, maoy moabli sa imong QR pass.')
        : t('Photo ID and a live selfie unlock your QR pass.', 'Ang photo ID ug live selfie maoy moabli sa imong QR pass.')}` });
  }
  const face = faceSetupGuide(biometrics, t);
  if (linked && face && !faceProfileSaved(biometrics) && pickupNeedsFace(overview, wallet)) {
    todos.push({ key: 'face', icon: ScanFace, tone: face.yourTurn ? 'amber' : 'primary', onPress: () => router.push({ pathname: '/flow/[step]', params: { step: 'capture' } }),
      title: t('Face setup for pickup', 'Face setup para sa pickup'), subtitle: face.status });
  }
  for (const program of programList.filter((item) => item.guide.yourTurn)) {
    todos.push({ key: `program:${program.id}`, icon: BookOpen, tone: 'amber', onPress: () => router.navigate('/(tabs)/programs'),
      title: `${program.short}: ${program.guide.status}`, subtitle: program.guide.next });
  }
  if (beneficiary && beneficiary.hasPassword === false) {
    todos.push({ key: 'password', icon: KeyRound, tone: 'accent', onPress: () => router.push('/account/password'),
      title: t('Set a password', 'Paghimo og password'), subtitle: t('Log in faster without waiting for a code.', 'Mas paspas nga pag-log in nga dili maghulat og code.') });
  }
  const registration = registrationGuide(status, t);

  return (
    <Page tabs header={false}>
      {/* 1. Who is signed in, alerts, and where their claim stands. */}
      <GradientCard style={{ gap: 16 }}>
        <View style={[s.row, { justifyContent: 'space-between', gap: 8 }]}>
          <Txt variant="caption" style={{ color: '#D9E6FF', letterSpacing: 1.5 }}>GARANTIYAID</Txt>
          <View style={[s.row, { gap: 8 }]}>
            <LanguageToggle light />
            <Pressable accessibilityRole="button" onPress={() => go('notifications')} hitSlop={8}
              accessibilityLabel={unread ? t(`Notifications, ${unread} unread`, `Mga pahibalo, ${unread} wala pa mabasa`) : t('Notifications', 'Mga pahibalo')}
              style={({ pressed }) => [s.heroBell, pressed && { opacity: 0.8 }]}>
              <Bell size={22} color={c.onPrimary} />
              {unread ? <View style={s.unreadDot} /> : null}
            </Pressable>
          </View>
        </View>
        <View style={[s.row, { gap: 12 }]}>
          <ProfileAvatar name={beneficiary ? name : 'GarantiyAid'} size={56} light verified={verified} />
          <View style={{ flex: 1, gap: 4 }}>
            <Txt variant="small" style={{ color: '#D9E6FF' }}>{greeting(t)},</Txt>
            <Txt variant="heading" numberOfLines={2} style={{ color: c.onPrimary, fontSize: 20, lineHeight: 26 }}>{beneficiary ? name : 'GarantiyAid'}</Txt>
            {programList.length > 0 ? (
              <View style={s.chips}>
                {programList.slice(0, 3).map((program) => {
                  const Icon = program.state === 'approved' ? CircleCheck : program.state === 'blocked' ? CircleAlert : Clock3;
                  return (
                    <Pressable key={program.id} accessibilityRole="button" onPress={() => router.navigate('/(tabs)/programs')}
                      accessibilityHint={t('Opens your programs', 'Ablihan ang imong mga programa')}
                      style={({ pressed }) => [s.chip, program.state === 'approved' && s.chipApproved, pressed && { opacity: 0.8 }]}>
                      <Icon size={14} color={program.state === 'approved' ? c.navy : c.onPrimary} />
                      <Txt variant="small" numberOfLines={1} style={[s.chipText, program.state === 'approved' && { color: c.navy }]}>
                        {program.state === 'approved' ? t(`${program.short} beneficiary`, `Benepisyaryo sa ${program.short}`) : `${program.short} · ${program.guide.status}`}
                      </Txt>
                    </Pressable>
                  );
                })}
              </View>
            ) : beneficiary && status.kind !== 'loading' ? (
              <View style={{ alignSelf: 'flex-start' }}>
                <Badge tone="light">{status.kind === 'linked'
                  ? (verified ? t('Verified · no program yet', 'Na-verify · wala pay programa') : t('Account linked · no program yet', 'Na-link · wala pay programa'))
                  : registration?.status ?? accountStatusText(status, t).title}</Badge>
              </View>
            ) : null}
          </View>
        </View>
        {nextStep ? (
          <Pressable accessibilityRole="button" onPress={() => go('claim-status')}
            accessibilityLabel={`${t('Your next step', 'Imong sunod nga lakang')}: ${nextStep.label}. ${nextStep.caption ?? ''}`}
            style={({ pressed }) => [s.nextStep, pressed && { opacity: 0.85 }]}>
            <View style={[s.row, { justifyContent: 'space-between' }]}>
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
            <View style={[s.row, { gap: 10 }]}>
              <View style={{ flex: 1, gap: 2 }}>
                <Txt variant="label" style={{ color: c.onPrimary }}>{nextStep.label}</Txt>
                {nextStep.caption ? <Txt variant="small" numberOfLines={2} style={{ color: '#DFEAFF' }}>{nextStep.caption}</Txt> : null}
              </View>
              <ChevronRight size={20} color={c.onPrimary} />
            </View>
          </Pressable>
        ) : null}
      </GradientCard>

      {/* 2. Before the link: where the registration stands and its one action. */}
      {!linked ? <AccountStatusCard status={status} /> : null}

      {/* 3. The programs this person applied for, each with its own status. */}
      {programList.length > 0 ? (
        <>
          <SectionHeader title={programList.length > 1 ? t('My programs', 'Akong mga programa') : t('My program', 'Akong programa')}
            action={t('Details', 'Detalye')} onAction={() => router.navigate('/(tabs)/programs')} />
          <Card style={{ gap: 0, paddingVertical: 4 }}>
            {programList.map((program, index) => (
              <Pressable key={program.id} accessibilityRole="button" onPress={() => router.navigate('/(tabs)/programs')}
                style={({ pressed }) => [s.programRow, index < programList.length - 1 && s.divider, pressed && { opacity: 0.85 }]}>
                <View style={[s.programMark, program.state === 'approved' ? s.markApproved : program.state === 'blocked' ? s.markBlocked : s.markPending]}>
                  <Txt variant="label" numberOfLines={1} style={{ fontSize: program.mark.length <= 3 ? 15 : program.mark.length <= 4 ? 13 : 11,
                    color: program.state === 'approved' ? c.greenInk : program.state === 'blocked' ? c.error : c.amber }}>{program.mark}</Txt>
                </View>
                <View style={{ flex: 1, gap: 3 }}>
                  <Txt variant="label">{program.name}</Txt>
                  {program.about ? <Txt variant="small" numberOfLines={2}>{program.about}</Txt> : null}
                  <View style={{ alignSelf: 'flex-start', marginTop: 2 }}>
                    <Badge tone={program.guide.tone === 'neutral' ? 'neutral' : program.guide.tone}>
                      {program.state === 'approved' ? t('Approved beneficiary', 'Aprobado nga benepisyaryo') : program.guide.status}
                    </Badge>
                  </View>
                </View>
                <ChevronRight size={20} color={c.subtle} />
              </Pressable>
            ))}
          </Card>
        </>
      ) : linked ? (
        <>
          <SectionHeader title={t('My program', 'Akong programa')} action={t('Programs', 'Mga programa')} onAction={() => router.navigate('/(tabs)/programs')} />
          <Card style={{ gap: 10 }}>
            <Txt variant="small">{t('You are not currently enrolled in an assistance program.', 'Wala ka pa ma-enroll sa bisan unsang programa sa ayuda.')}</Txt>
            <Button variant="outline" icon={BookOpen} onPress={() => router.navigate('/(tabs)/programs')}>{t('Browse programs', 'Tan-awa ang mga programa')}</Button>
          </Card>
        </>
      ) : null}

      {/* 4. What is left to do, and who does it. */}
      {todos.length > 0 ? (
        <>
          <SectionHeader title={t('To do', 'Buhaton')} />
          <Card style={{ gap: 0, paddingVertical: 4 }}>
            {todos.map((todo, index) => (
              <MenuRow key={todo.key} title={todo.title} subtitle={todo.subtitle} icon={todo.icon} tone={todo.tone}
                onPress={todo.onPress} last={index === todos.length - 1} />
            ))}
          </Card>
        </>
      ) : null}

      {linked ? (
        <>
          {/* 2. The next thing to collect. */}
          <SectionHeader title={t('Next pickup', 'Sunod nga pickup')} action={aid.supported ? t('All assistance', 'Tanang ayuda') : undefined}
            onAction={() => router.navigate('/(tabs)/wallet')} />
          {nextPickup ? (
            <PickupCard pickup={nextPickup} t={t} />
          ) : schedule ? (
            <Card style={{ gap: 10 }}>
              <Txt variant="label">{schedule.program.name}</Txt>
              <Txt variant="small">{formatDate(schedule.date)} · {formatTimeSlot(schedule.slotStart, schedule.slotEnd)}</Txt>
              <Txt variant="small">{schedule.location} · {t('Queue', 'Pila')} {formatQueueNumber(schedule.queueNumber)}</Txt>
              {canUseQrPass(status) ? <Button icon={QrCode} onPress={() => go('qr-pass', { distributionId: schedule.distributionId })}>{t('Show Claim QR', 'Ipakita ang Claim QR')}</Button> : null}
            </Card>
          ) : overviewLoading && !overview ? (
            <LoadingSkeleton label={t('Loading your schedule…', 'Nag-load sa imong iskedyul…')} lines={2} />
          ) : overviewError ? (
            <Card style={{ gap: 10 }}>
              <Txt variant="small">{t('Your schedule could not be loaded.', 'Wala ma-load ang imong iskedyul.')}</Txt>
              <Button variant="outline" icon={RefreshCw} onPress={() => void refreshOverview()}>{t('Try again', 'Sulayi pag-usab')}</Button>
            </Card>
          ) : (
            <EmptyState icon={CalendarDays} title={t('No pickup scheduled', 'Walay naka-iskedyul nga pickup')}
              body={t('Your pickup appears here when the office assigns you to a distribution.', 'Makita dinhi ang imong pickup inig assign sa opisina kanimo sa usa ka distribution.')} />
          )}

        </>
      ) : null}

      {/* 4. Latest notices. */}
      {linked && recent.length > 0 ? (
        <>
          <SectionHeader title={t('Notifications', 'Mga pahibalo')} action={t('See all', 'Tan-awa tanan')} onAction={() => go('notifications')} />
          {recent.map((notice) => {
            const pickup = pickupNotice(notice, wallet, t);
            const title = pickup?.title ?? t(notice.title, notice.titleBs ?? notice.title);
            return (
              <NotificationCard key={notice.id}
                icon={notice.notificationType === 'claim' ? CircleCheck : notice.notificationType === 'schedule' ? CalendarDays : Bell}
                tone={notice.notificationType === 'claim' ? 'green' : 'primary'}
                title={title} message={pickup?.message ?? t(notice.message, notice.messageBs ?? notice.message)}
                time={notice.sentAt ? formatDateTime(notice.sentAt) : ''} unread={!notice.readAt}
                accessibilityLabel={`${title}. ${notice.readAt ? t('Read', 'Nabasa na') : t('Unread', 'Wala pa mabasa')}`}
                onPress={() => go('notification-details', { id: notice.id })} />
            );
          })}
        </>
      ) : null}

      {/* 5. Shortcuts the person can use now. */}
      <SectionHeader title={t('Quick actions', 'Dali nga aksyon')} />
      <View style={s.grid}>
        {linked ? (
          <>
            {canUseQrPass(status) && (qrPickups.length > 0 || schedule) ? <QuickAction style={s.gridItem} label={t('Claim QR', 'Claim QR')} icon={QrCode} onPress={openQr} /> : null}
            <QuickAction style={s.gridItem} label={t('My assistance', 'Akong ayuda')} icon={WalletIcon} tone="green" onPress={() => router.navigate('/(tabs)/wallet')} />
            <QuickAction style={s.gridItem} label={t('Programs', 'Mga programa')} icon={BookOpen} tone="navy" onPress={() => router.navigate('/(tabs)/programs')} />
          </>
        ) : IS_SHARED_BACKEND ? (
          <>
            <QuickAction style={s.gridItem} label={t('My requests', 'Akong mga request')} icon={Landmark} onPress={() => router.push('/requests')} />
            <QuickAction style={s.gridItem} label={t('Programs', 'Mga programa')} icon={BookOpen} tone="navy" onPress={() => router.navigate('/(tabs)/programs')} />
          </>
        ) : null}
        <QuickAction style={s.gridItem} label={t('Help', 'Tabang')} icon={CircleHelp} tone="accent" onPress={() => router.navigate('/(tabs)/help')} />
      </View>
    </Page>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  heroBell: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.14)' },
  unreadDot: { position: 'absolute', top: 10, right: 11, width: 10, height: 10, borderRadius: 5, backgroundColor: '#F59E0B', borderWidth: 2, borderColor: c.primary },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '100%', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.16)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.28)' },
  chipApproved: { backgroundColor: '#FFFFFF', borderColor: '#FFFFFF' },
  chipText: { color: c.onPrimary, fontFamily: fonts.semibold, fontSize: 12, flexShrink: 1 },
  nextStep: { gap: 10, padding: 14, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.12)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)' },
  heroBar: { flex: 1, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.25)' },
  programRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14 },
  programMark: { width: 52, height: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  markApproved: { backgroundColor: c.greenSoft },
  markPending: { backgroundColor: c.amberSoft },
  markBlocked: { backgroundColor: c.errorSoft },
  bell: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: c.card, borderWidth: 1, borderColor: c.outline },
  badge: { position: 'absolute', top: 4, right: 2, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: 9, backgroundColor: c.error, alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: c.onPrimary, fontSize: 11, lineHeight: 14, fontFamily: fonts.bold },
  verified: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: c.greenSoft, borderRadius: radius.md, paddingVertical: 10, paddingHorizontal: 12 },
  note: { backgroundColor: c.amberSoft, borderRadius: radius.sm, padding: 10 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 },
  divider: { borderBottomWidth: 1, borderBottomColor: c.outline },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  // Up to four shortcuts share one row; labels may wrap to two lines.
  gridItem: { flexBasis: '22%', flexGrow: 1, minWidth: 72 },
});
