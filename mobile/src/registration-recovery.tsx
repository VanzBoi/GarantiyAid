import React from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { CircleHelp, IdCard, LogIn } from 'lucide-react-native';
import { Button, Card, flow, IconCircle, Notice, Page, Txt } from './components';
import { useDemo } from './state';
import type { Intake } from './api';
import type { Translate } from './format';

// The shared API currently represents a staff recovery referral as a correction
// with one of these fixed messages, rather than a separate status.
export function isOfficeRecoveryNote(note: string | null | undefined) {
  return note === 'Contact the barangay office for account recovery.'
    || note === 'Contact the barangay office for assisted account recovery using your existing record.';
}

export function isRegistrationRecovery(intake: Intake | null | undefined) {
  return intake?.kind === 'REGISTRATION' && intake.status === 'CORRECTION'
    && !intake.correction?.targets?.length && isOfficeRecoveryNote(intake.correction?.note);
}

export function RegistrationRecovery({ t, canSendEvidence = false }: { t: Translate; canSendEvidence?: boolean }) {
  return (
    <>
      <Notice tone="warning">
        {t(
          'Your beneficiary record is already linked to a mobile account. Log in with the number you used for that account. If you no longer have that number, ask your barangay office to help recover the account.',
          'Naka-link na ang imong rekord sa usa ka mobile account. Log in gamit ang numero nga imong gigamit sa maong account. Kung wala na nimo kana nga numero, pangayo og tabang sa barangay office aron mabawi ang account.',
        )}
      </Notice>
      {canSendEvidence && <Button onPress={() => router.push({ pathname: '/requests/registration', params: { recovery: '1' } })}>
        {t('Send recovery evidence', 'Ipadala ang ebidensya sa pagbawi')}
      </Button>}
      <Button onPress={() => flow('login')}>{t('Log in to my existing account', 'Log in sa akong daang account')}</Button>
      <Button variant="outline" onPress={() => router.push('/account-recovery')}>{t('I no longer have that number', 'Wala na nako ang maong numero')}</Button>
    </>
  );
}

/**
 * The beneficiary record is linked to another mobile account. The office system has no self-service move to a new
 * number, so this screen explains the two real options: log in with the linked number, or get help from the office.
 */
export function AccountRecoveryScreen() {
  const { t, beneficiary, accessToken, linkRequest } = useDemo();
  const canSendEvidence = !!accessToken && beneficiary?.phoneVerified === true && beneficiary.linkStatus !== 'LINKED'
    && beneficiary.status !== 'archived' && linkRequest !== undefined
    && linkRequest?.status !== 'SUBMITTED' && linkRequest?.status !== 'COMPLETED';
  const steps = [
    { icon: LogIn, title: t('Still have the other number?', 'Naa pa nimo ang laing numero?'),
      body: t('Log out here and log in with the number that is linked to your record. Everything is there.',
        'Pag-log out dinhi ug pag-log in gamit ang numero nga naka-link sa imong rekord. Naa didto ang tanan.') },
    { icon: IdCard, title: t('Lost that number?', 'Nawala ang maong numero?'),
      body: t('Verify your new number in the app. Send your photo ID and a live selfie for account recovery, then bring the ID to your barangay office. A System Administrator can move access to the new number after checking that the record is yours.',
        'I-verify ang bag-ong numero sa app. Ipadala ang photo ID ug live selfie para sa pagbawi sa account, unya dad-a ang ID sa barangay office. Mabalhin sa System Administrator ang access human masusi nga imo ang rekord.') },
    { icon: CircleHelp, title: t('Have a question?', 'Naa kay pangutana?'),
      body: t('Ask the assistant in Help. It can pass your question to staff.', 'Pangutana sa assistant sa Tabang. Mapasa niini ang imong pangutana sa staff.') },
  ];
  return (
    <Page title={t('Account recovery', 'Pagbawi sa account')}>
      <Notice tone="warning">
        {t('Your beneficiary record is already linked to another mobile account, so this account cannot open it.',
          'Naka-link na ang imong beneficiary record sa laing mobile account, busa dili kini maablihan niini nga account.')}
      </Notice>
      <Card style={{ gap: 16 }}>
        {steps.map((step) => (
          <View key={step.title} style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
            <IconCircle icon={step.icon} size={40} square />
            <View style={{ flex: 1, gap: 2 }}>
              <Txt variant="label">{step.title}</Txt>
              <Txt variant="small">{step.body}</Txt>
            </View>
          </View>
        ))}
      </Card>
      {canSendEvidence && <Button onPress={() => router.push({ pathname: '/requests/registration', params: { recovery: '1' } })}>
        {t('Send recovery evidence', 'Ipadala ang ebidensya sa pagbawi')}
      </Button>}
      {!accessToken && <Button onPress={() => flow('valid-id')}>{t('Register with a new number', 'Pagrehistro gamit ang bag-ong numero')}</Button>}
      <Button onPress={() => flow('login')}>{t('Log in with the other number', 'Log in gamit ang laing numero')}</Button>
      <Button variant="outline" onPress={() => router.navigate('/(tabs)/help')}>{t('Ask for help', 'Pangayo og tabang')}</Button>
    </Page>
  );
}
