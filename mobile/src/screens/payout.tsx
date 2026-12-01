import React, { useRef, useState } from 'react';
import { Share, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { CircleAlert, CircleCheck, Clock3, Headset, Phone, ReceiptText, RefreshCw, Send, Share2, Smartphone } from 'lucide-react-native';
import {
  Badge,
  Button,
  Card,
  Divider,
  Field,
  go,
  IconCircle,
  KeyValue,
  LoadingSkeleton,
  Notice,
  Page,
  ScreenIntro,
  Timeline,
  Txt,
  usePullRefresh,
  type TimelineStep,
} from '../components';
import { ApiRequestError, requestSimulatedPayout, type SimulatedPayout } from '../api';
import {
  findPayoutClaim,
  isGcashNumber,
  maskGcashNumber,
  normalizeGcashInput,
  PAYOUT_SIMULATION_LABEL,
  payoutState,
  payoutStateLabel,
  payoutStateTone,
  type PayoutState,
} from '../assistance';
import { peso, useDemo } from '../state';
import { formatDateTime } from '../format';
import { colors as c } from '../theme';

type Translate = (en: string, bs: string) => string;

/** Routes: /payout/request?claimId=…, /payout/status?claimId=…, /payout/receipt?claimId=… or ?reference=… */
export function PayoutScreen() {
  const { step, claimId, reference } = useLocalSearchParams<{ step: string; claimId?: string; reference?: string }>();
  const { wallet, walletLoading, walletError, refreshWallet, refreshOverview, t } = useDemo();
  usePullRefresh(() => Promise.all([refreshWallet(), refreshOverview()]));
  const titles: Record<string, string> = {
    request: t('Request simulated payout', 'Pangayo og simulated payout'),
    status: t('Payout status', 'Kahimtang sa payout'),
    receipt: t('Payout receipt', 'Resibo sa payout'),
  };
  const title = titles[step] ?? t('My Assistance', 'Akong Ayuda');
  if (walletLoading && !wallet) return <Page title={title}><LoadingSkeleton label={t('Loading your assistance…', 'Nag-load sa imong ayuda…')} /></Page>;
  if (walletError && !wallet) {
    return (
      <Page title={title}>
        <Notice tone="error">{t('Your assistance records could not be loaded.', 'Wala ma-load ang imong rekord sa ayuda.')}</Notice>
        <Button onPress={() => void refreshWallet()}>{t('Try again', 'Sulayi pag-usab')}</Button>
      </Page>
    );
  }
  if (step === 'request') return <RequestPayout title={title} claimId={claimId ?? ''} />;
  const claim = findPayoutClaim(wallet, { claimId, reference });
  if (!claim?.payout) {
    return (
      <Page title={title}>
        <Notice>{t('This payout is not on your account. Pull down to refresh, or open My Assistance.',
          'Wala kini nga payout sa imong account. I-drag paubos aron i-refresh, o ablihi ang Akong Ayuda.')}</Notice>
        <Button onPress={() => router.navigate('/(tabs)/wallet')}>{t('Open My Assistance', 'Ablihi ang Akong Ayuda')}</Button>
      </Page>
    );
  }
  const program = claim.program.name;
  if (step === 'receipt') return <PayoutReceipt title={title} program={program} payout={claim.payout} t={t} />;
  return <PayoutStatus title={title} program={program} payout={claim.payout} claimId={claim.id ?? ''} t={t} />;
}

export function SimulationLabel({ t }: { t: Translate }) {
  return <Badge center tone="info">{t(PAYOUT_SIMULATION_LABEL.en, PAYOUT_SIMULATION_LABEL.bs)}</Badge>;
}

function RequestPayout({ title, claimId }: { title: string; claimId: string }) {
  const { accessToken, wallet, refreshWallet, reset, t } = useDemo();
  const claim = [...(wallet?.currentClaim ? [wallet.currentClaim] : []), ...(wallet?.claims ?? [])].find((item) => item.id === claimId);
  const [number, setNumber] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<{ number?: string; confirm?: string }>({});
  const [stage, setStage] = useState<'number' | 'confirm'>('number');
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState('');
  const busy = useRef(false);
  if (!claim) {
    return (
      <Page title={title}>
        <Notice>{t('This assistance is not on your account.', 'Wala kini nga ayuda sa imong account.')}</Notice>
        <Button onPress={() => router.navigate('/(tabs)/wallet')}>{t('Open My Assistance', 'Ablihi ang Akong Ayuda')}</Button>
      </Page>
    );
  }
  // A request already exists for this credit: follow that one.
  if (claim.payout) {
    return (
      <Page title={title}>
        <Notice>{t('You already asked for this payout.', 'Nakapangayo na ka niini nga payout.')}</Notice>
        <Button onPress={() => router.replace({ pathname: '/payout/[step]', params: { step: 'status', claimId } })}>
          {t('View payout status', 'Tan-awa ang kahimtang sa payout')}
        </Button>
      </Page>
    );
  }
  const review = () => {
    const next: typeof errors = {};
    if (!isGcashNumber(number)) next.number = t('Enter the 11-digit GCash number that starts with 09.', 'Isulod ang 11 ka numero sa GCash nga nagsugod sa 09.');
    if (confirm !== number) next.confirm = t('The numbers do not match.', 'Dili parehas ang mga numero.');
    setErrors(next);
    if (!next.number && !next.confirm) setStage('confirm');
  };
  const submit = async () => {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setFailure('');
    try {
      await requestSimulatedPayout(accessToken, claimId, number);
      await refreshWallet();
      router.replace({ pathname: '/payout/[step]', params: { step: 'status', claimId } });
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 401) { await reset(); return; }
      const code = error instanceof ApiRequestError ? error.code : '';
      setFailure(code === 'PAYOUT_CREDIT_UNAVAILABLE'
        ? t('This assistance cannot be paid out yet. Staff must first record the credit, and the claim must not be under review.',
          'Dili pa ma-payout kini nga ayuda. Kinahanglan una nga irekord sa staff ang credit, ug dili kini gisusi.')
        : code === 'PAYOUT_BALANCE_UNAVAILABLE'
          ? t('Your available balance is not enough for this payout. Pull down on My Assistance to refresh.',
            'Kulang ang imong available nga balanse para niini nga payout. I-drag paubos ang Akong Ayuda aron i-refresh.')
          : code === 'NETWORK_ERROR'
            ? t('Cannot connect right now. Check your internet connection and try again.', 'Dili makakonektar karon. Susiha ang internet ug sulayi pag-usab.')
            : t('The payout request could not be sent. Try again.', 'Wala maipadala ang hangyo sa payout. Sulayi pag-usab.'));
    } finally {
      busy.current = false;
      setSending(false);
    }
  };
  if (stage === 'confirm') {
    return (
      <Page title={t('Confirm payout', 'Kumpirmaha ang payout')}>
        <ScreenIntro icon={Send} tone="green" size={60} title={t('Check before you send', 'Susiha sa dili pa ipadala')}
          subtitle={t('DSWD reviews the request before the simulated payout completes.', 'Susihon sa DSWD ang hangyo sa dili pa makompleto ang simulated payout.')} />
        <Card style={{ gap: 12 }}>
          <View style={{ alignItems: 'center', gap: 4 }}>
            <Txt variant="small">{t('Payout amount', 'Kantidad sa payout')}</Txt>
            <Txt variant="display" style={{ color: c.greenInk }}>{peso(claim.amount)}</Txt>
            <Txt variant="small">{t('The full credit is paid out.', 'Ang tibuok credit ang ma-payout.')}</Txt>
          </View>
          <Divider dashed />
          <KeyValue label={t('Program', 'Programa')} value={claim.program.name} />
          <KeyValue label={t('GCash number', 'GCash number')} value={maskGcashNumber(number)} strong />
          <KeyValue label={t('Method', 'Paagi')} value={t('GCash (simulated)', 'GCash (simulated)')} />
        </Card>
        <SimulationLabel t={t} />
        {failure ? <Notice tone="error">{failure}</Notice> : null}
        <Button icon={Send} loading={sending} onPress={() => void submit()}>{t('Confirm payout request', 'Kumpirmaha ang hangyo')}</Button>
        <Button variant="outline" disabled={sending} onPress={() => setStage('number')}>{t('Change number', 'Usba ang numero')}</Button>
      </Page>
    );
  }
  return (
    <Page title={title}>
      <ScreenIntro icon={Smartphone} tone="primary" size={60} title={t('Where should we send it?', 'Asa nato ipadala?')}
        subtitle={t('Enter your existing GCash number. It can be different from the number you log in with.',
          'Isulod ang imong GCash number. Mahimong lahi kini sa numero nga imong gigamit sa pag-log in.')} />
      <Card style={{ gap: 14 }}>
        <KeyValue label={t('Program', 'Programa')} value={claim.program.name} />
        <KeyValue label={t('Payout amount', 'Kantidad sa payout')} value={peso(claim.amount)} strong />
      </Card>
      <Field label={t('GCash number', 'GCash number')} value={number} keyboardType="phone-pad" maxLength={11} icon={Phone}
        placeholder="09XXXXXXXXX" autoComplete="off"
        onChangeText={(value) => { setNumber(normalizeGcashInput(value)); setErrors((previous) => ({ ...previous, number: undefined })); }}
        error={errors.number} />
      <Field label={t('Confirm GCash number', 'Kumpirmaha ang GCash number')} value={confirm} keyboardType="phone-pad" maxLength={11} icon={Phone}
        placeholder="09XXXXXXXXX" autoComplete="off"
        onChangeText={(value) => { setConfirm(normalizeGcashInput(value)); setErrors((previous) => ({ ...previous, confirm: undefined })); }}
        error={errors.confirm} />
      <Notice>{t('Use a GCash account in your own name. Only the last four digits are saved.',
        'Gamita ang GCash account nga sa imong kaugalingong ngalan. Ang katapusang upat ka numero ra ang matipig.')}</Notice>
      <SimulationLabel t={t} />
      <Button onPress={review}>{t('Continue', 'Padayon')}</Button>
    </Page>
  );
}

export function payoutSteps(state: PayoutState, t: Translate): TimelineStep[] {
  const done = state === 'completed';
  return [
    { label: t('Request sent', 'Gipadala ang hangyo'), state: 'done' },
    { label: t('DSWD approval', 'Pag-apruba sa DSWD'), state: done || state === 'processing' ? 'done' : state === 'failed' ? 'blocked' : 'current' },
    { label: t('Processing', 'Gi-proseso'), state: done ? 'done' : state === 'processing' ? 'current' : state === 'failed' ? 'blocked' : 'todo' },
    { label: t('Completed (simulated)', 'Kompleto (simulated)'), state: done ? 'done' : 'todo' },
  ];
}

function PayoutStatus({ title, program, payout, claimId, t }: { title: string; program: string; payout: SimulatedPayout; claimId: string; t: Translate }) {
  const { walletLoading, refreshWallet } = useDemo();
  const state = payoutState(payout);
  const icon = state === 'completed' ? CircleCheck : state === 'failed' ? CircleAlert : Clock3;
  return (
    <Page title={title}>
      <View style={{ alignItems: 'center', gap: 8 }}>
        <IconCircle icon={icon} tone={state === 'completed' ? 'green' : state === 'failed' ? 'error' : 'amber'} size={64} />
        <Badge center tone={payoutStateTone(state)}>{payoutStateLabel(state, t)}</Badge>
        <Txt variant="display">{peso(Number(payout.amount))}</Txt>
      </View>
      <Card><Timeline steps={payoutSteps(state, t)} /></Card>
      <Card style={{ gap: 12 }}>
        <KeyValue label={t('Program', 'Programa')} value={program} />
        <KeyValue label={t('GCash number', 'GCash number')} value={payout.maskedDestination} />
        <KeyValue label={t('Reference No.', 'Numero sa reperensya')} value={payout.referenceNo} strong />
        <KeyValue label={t('Requested', 'Gipangayo')} value={formatDateTime(payout.requestedAt)} />
        {payout.completedAt ? <KeyValue label={t('Completed', 'Nakompleto')} value={formatDateTime(payout.completedAt)} /> : null}
      </Card>
      <SimulationLabel t={t} />
      {state === 'awaiting_approval' && <Notice>{t('DSWD reviews payout requests from the web app. You get a notice here when it completes.',
        'Susihon sa DSWD ang mga hangyo sa payout gikan sa web app. Makadawat ka og pahibalo dinhi inig kompleto.')}</Notice>}
      {state === 'failed' && <Notice tone="error">{t('The simulated payout failed. Your assistance is still recorded. Talk to staff about what to do next.',
        'Napakyas ang simulated payout. Narekord gihapon ang imong ayuda. Pakigsulti sa staff kon unsay sunod nga buhaton.')}</Notice>}
      {state === 'completed'
        ? <Button icon={ReceiptText} onPress={() => router.replace({ pathname: '/payout/[step]', params: { step: 'receipt', claimId } })}>{t('View receipt', 'Tan-awa ang resibo')}</Button>
        : <Button variant="outline" icon={RefreshCw} loading={walletLoading} onPress={() => void refreshWallet()}>{t('Refresh status', 'I-refresh ang kahimtang')}</Button>}
      {state === 'failed' && <Button variant="outline" icon={Headset} onPress={() => go('support')}>{t('Talk to staff', 'Pakigsulti sa staff')}</Button>}
    </Page>
  );
}

function PayoutReceipt({ title, program, payout, t }: { title: string; program: string; payout: SimulatedPayout; t: Translate }) {
  const [shareError, setShareError] = useState(false);
  const state = payoutState(payout);
  const date = payout.completedAt ?? payout.requestedAt;
  const share = async () => {
    setShareError(false);
    try {
      await Share.share({ message: [
        'GarantiyAid simulated payout receipt',
        `Program: ${program}`,
        `Amount: ${peso(Number(payout.amount))}`,
        `GCash number: ${payout.maskedDestination}`,
        `Date: ${formatDateTime(date)}`,
        `Reference No.: ${payout.referenceNo}`,
        `Status: ${payoutStateLabel(state, (en) => en)}`,
        PAYOUT_SIMULATION_LABEL.en,
      ].join('\n') });
    } catch {
      setShareError(true);
    }
  };
  return (
    <Page title={title}>
      <View style={{ alignItems: 'center', gap: 8 }}>
        <IconCircle icon={state === 'completed' ? CircleCheck : Clock3} tone={state === 'completed' ? 'green' : 'amber'} size={64} />
        <Txt variant="label">{t('Simulated GCash payout', 'Simulated GCash payout')}</Txt>
        <Txt variant="display" style={{ color: c.greenInk }}>{peso(Number(payout.amount))}</Txt>
        <Badge center tone={payoutStateTone(state)}>{payoutStateLabel(state, t)}</Badge>
      </View>
      <Divider dashed />
      <Card style={{ gap: 12 }}>
        <KeyValue label={t('Program', 'Programa')} value={program} />
        <KeyValue label={t('Amount', 'Kantidad')} value={peso(Number(payout.amount))} />
        <KeyValue label={t('GCash number', 'GCash number')} value={payout.maskedDestination} />
        <KeyValue label={t('Date', 'Petsa')} value={formatDateTime(date)} />
        <KeyValue label={t('Reference No.', 'Numero sa reperensya')} value={payout.referenceNo} strong />
      </Card>
      <SimulationLabel t={t} />
      {shareError && <Notice tone="error">{t('Sharing is not available on this device.', 'Dili magamit ang pag-share niini nga device.')}</Notice>}
      <Button variant="outline" icon={Share2} onPress={() => void share()}>{t('Share receipt', 'I-share ang resibo')}</Button>
      <Button variant="ghost" onPress={() => router.navigate('/(tabs)/wallet')}>{t('Back to My Assistance', 'Balik sa Akong Ayuda')}</Button>
    </Page>
  );
}
