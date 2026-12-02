import React, { useCallback, useEffect, useRef } from 'react';
import { AppState, Pressable, StyleSheet, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import {
  Bell,
  BookOpen,
  CalendarDays,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  Clock3,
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
  IconCircle,
  LanguageToggle,
  LoadingSkeleton,
  NotificationCard,
  Page,
  QuickAction,
  SectionHeader,
  Txt,
  usePullRefresh,
} from '../components';
import { useAccountStatus, useDemo } from '../state';
import { IS_SHARED_BACKEND } from '../api';
import {
  accountStatusText,
  applicationAction,
  applicationActionLabel,
  canUseQrPass,
  canUseRecord,
  enrollmentSummary,
  type AccountStatus,
} from '../account-state';
import { assistanceSummary, pickupNotice } from '../assistance';
import { PickupCard } from './pickup';
import { formatDate, formatDateTime, formatQueueNumber, formatTimeSlot } from '../format';
import { programShortName } from '../programs';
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

export function HomeScreen() {
  const {
    name, beneficiary, overview, overviewLoading, overviewError, refreshOverview, wallet, refreshWallet,
    notifications, refreshNotifications, refreshAccountStatus, refreshAll, accessToken, t,
  } = useDemo();
  const status = useAccountStatus();
  const linked = canUseRecord(status);
  const aid = assistanceSummary(wallet);
  const programs = enrollmentSummary(overview);

  // Staff decisions (link, identity, programs, schedules, claims) are read when Home is opened again, at most every
  // 30 seconds, and when the app comes back to the front. Pull down reads everything at once.
  const lastRead = useRef(0);
  const read = useRef(() => {});
  read.current = () => {
    if (!accessToken || Date.now() - lastRead.current < 30_000) return;
    lastRead.current = Date.now();
    void refreshAccountStatus();
    if (linked) { void refreshOverview(); void refreshWallet(); void refreshNotifications(); }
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

  return (
    <Page tabs header={false}>
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <View style={{ flex: 1, gap: 2 }}>
          <Txt variant="small">{greeting(t)},</Txt>
          <Txt variant="heading" numberOfLines={2} style={{ fontSize: 22, lineHeight: 28 }}>{beneficiary ? name : 'GarantiyAid'}</Txt>
        </View>
        <LanguageToggle />
        <Pressable accessibilityRole="button" onPress={() => go('notifications')} hitSlop={8}
          accessibilityLabel={unread ? t(`Notifications, ${unread} unread`, `Mga pahibalo, ${unread} wala pa mabasa`) : t('Notifications', 'Mga pahibalo')}
          style={({ pressed }) => [s.bell, pressed && { opacity: 0.7 }]}>
          <Bell size={22} color={c.navy} />
          {unread ? <View style={s.badge}><Txt variant="small" style={s.badgeText}>{unread > 9 ? '9+' : unread}</Txt></View> : null}
        </Pressable>
      </View>

      {/* 1. Where the account stands. */}
      <AccountStatusCard status={status} compact />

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

          {/* 3. Programs and their status. */}
          <SectionHeader title={t('My programs', 'Akong mga programa')} action={t('Programs', 'Mga programa')} onAction={() => router.navigate('/(tabs)/programs')} />
          {programs.kind === 'none' ? (
            <Card style={{ gap: 10 }}>
              <Txt variant="small">{t('You are not currently enrolled in an assistance program.', 'Wala ka pa ma-enroll sa bisan unsang programa sa ayuda.')}</Txt>
              <Button variant="outline" icon={BookOpen} onPress={() => router.navigate('/(tabs)/programs')}>{t('Browse programs', 'Tan-awa ang mga programa')}</Button>
            </Card>
          ) : (
            <Card style={{ gap: 0, paddingVertical: 6 }}>
              {(overview?.enrollments ?? []).slice(0, 3).map((enrollment, index, list) => {
                const label = applicationActionLabel(applicationAction(enrollment, { open: true, submitting: false }), t);
                return (
                  <Pressable key={enrollment.id} accessibilityRole="button" onPress={() => router.navigate('/(tabs)/programs')}
                    style={[s.listRow, index < list.length - 1 && s.divider]}>
                    <Txt variant="label" numberOfLines={2} style={{ flex: 1 }}>{programShortName(enrollment.program.code, enrollment.program.name)}</Txt>
                    <Badge tone={label.tone}>{label.label}</Badge>
                  </Pressable>
                );
              })}
            </Card>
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
