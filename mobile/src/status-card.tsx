import React from 'react';
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { UserRound } from 'lucide-react-native';
import { Badge, Button, Card, Txt, flow, go } from './components';
import type { GuideTarget, StatusGuide } from './status-guide';
import { colors as c } from './theme';

type Translate = (en: string, bs: string) => string;

/** Opens what a guide's one action points to. `refresh` re-reads the saved status on the screen that shows it. */
export function openGuideTarget(target: GuideTarget, onRefresh?: () => void) {
  if (typeof target === 'object') {
    if ('qr' in target) return go('qr-pass', { distributionId: target.qr });
    return router.push({ pathname: '/pickup/[step]', params: { step: 'details', scheduleId: target.pickup } });
  }
  switch (target) {
    case 'refresh': return onRefresh?.();
    case 'send-registration': case 'fix-registration': return router.push('/requests/registration');
    case 'recovery': return router.push('/account-recovery');
    case 'verify-identity': return router.push('/identity');
    case 'programs': return router.navigate('/(tabs)/programs');
    case 'assistance': return router.navigate('/(tabs)/wallet');
    case 'face-consent': return flow('consent');
    case 'face-setup': return flow('capture');
    case 'qr-pass': return go('qr-pass');
  }
}

/**
 * The status block at the top of a step's screen: the saved status, who acts next, what happens next, and at most one
 * action. `extra` sits between the explanation and the action (for example the staff's reason for a correction).
 */
export function StatusCard({ guide, t, label, onRefresh, refreshing, extra, hideAction }: {
  guide: StatusGuide; t: Translate; label?: string; onRefresh?: () => void; refreshing?: boolean; extra?: React.ReactNode; hideAction?: boolean;
}) {
  const action = hideAction ? undefined : guide.action;
  return (
    <Card style={{ gap: 10 }}>
      <Txt variant="caption" style={{ color: c.muted }}>{label ?? t('STATUS', 'KAHIMTANG')}</Txt>
      <Badge tone={guide.tone}>{guide.status}</Badge>
      <View style={s.row} accessible accessibilityLabel={`${t('Next step', 'Sunod nga lakang')}: ${guide.actor}`}>
        <UserRound size={18} color={guide.yourTurn ? c.primary : c.muted} />
        <Txt variant="label" style={{ flex: 1 }}>
          {t('Next step', 'Sunod nga lakang')}: {guide.yourTurn ? t('you', 'ikaw') : guide.actor}
        </Txt>
      </View>
      <Txt variant="small">{guide.next}</Txt>
      {extra}
      {action ? (
        <Button variant={action.target === 'refresh' ? 'outline' : 'primary'} loading={action.target === 'refresh' && refreshing}
          onPress={() => openGuideTarget(action.target, onRefresh)}>{action.label}</Button>
      ) : null}
    </Card>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
