import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { Bot, ChevronDown, ChevronUp, Headset, Landmark, LifeBuoy } from 'lucide-react-native';
import { Button, Card, go, IconCircle, Notice, Page, SectionHeader, Txt } from '../components';
import { useAccountStatus, useDemo } from '../state';
import { canUseRecord } from '../account-state';
import { colors as c } from '../theme';

type Translate = (en: string, bs: string) => string;

/** Answers that describe how GarantiyAid and the barangay office system actually work; nothing is promised beyond that. */
function questions(t: Translate) {
  return [
    { q: t('How do I link my beneficiary account?', 'Unsaon nako pag-link sa akong beneficiary account?'),
      a: t('Open My requests and send your registration: your details, a photo ID and a live selfie. Your barangay office reviews it on their system. You get a notice when they link your account or ask for a correction.',
        'Ablihi ang Akong mga request ug ipadala ang imong rehistro: imong detalye, photo ID ug live selfie. Susihon kini sa imong barangay office. Makadawat ka og pahibalo inig link nila sa imong account o kung naay ipatul-id.') },
    { q: t('Why can I not see my QR claim pass?', 'Nganong dili nako makita ang akong QR claim pass?'),
      a: t('The QR claim pass needs three things: a linked account, an approved identity check, and a pickup or schedule at an event that uses QR. Each pickup card in Assistance has its own Show Claim QR.',
        'Ang QR claim pass nanginahanglan og tulo: na-link nga account, naaprobahan nga identity check, ug pickup o iskedyul sa event nga naggamit og QR. Ang matag pickup card sa Ayuda naay kaugalingong Ipakita ang Claim QR.') },
    { q: t('How do I apply for a program?', 'Unsaon nako pag-apply og programa?'),
      a: t('Open Programs. Send the required documents, then tap Apply now. Staff review your application, and its status (pending, under review, approved, not approved) shows there.',
        'Ablihi ang Mga programa. Ipadala ang gikinahanglang dokumento, unya i-tap ang Pag-apply karon. Susihon sa staff ang imong aplikasyon, ug makita didto ang kahimtang niini.') },
    { q: t('When does my total cash remaining go down?', 'Kanus-a mokunhod ang akong total nga cash?'),
      a: t('Only after staff record the cash handover at the counter. Verification and DSWD approval move the cash to Ready for handover, but the total stays the same until you receive it.',
        'Human lang irekord sa staff ang paghatag sa cash sa counter. Ang verification ug pag-aprobar sa DSWD mobalhin sa cash ngadto sa Andam na ihatag, apan dili mausab ang total hangtod madawat nimo.') },
    { q: t('What should I bring on claiming day?', 'Unsa akong dad-on sa adlaw sa pag-claim?'),
      a: t('Bring your phone with the claim QR for that pickup and a valid ID. Go to the venue at your scheduled time and follow the staff’s instructions.',
        'Dad-a ang imong phone nga naay claim QR sa maong pickup ug valid ID. Adto sa lugar sa imong iskedyul nga oras ug sunda ang instruksyon sa staff.') },
    { q: t('I did not get the SMS code.', 'Wala nako madawat ang SMS code.'),
      a: t('Wait one minute, check that the number is right, and ask for a new code. If you set a password, you can log in with it instead.',
        'Paghulat og usa ka minuto, susiha nga sakto ang numero, ug pangayo og bag-ong code. Kung naa kay password, makalog in ka gamit niini.') },
    { q: t('My record is linked to another number.', 'Naka-link ang akong rekord sa laing numero.'),
      a: t('Log in with that number. If you no longer have it, visit your barangay office with a valid ID so staff can help you.',
        'Log in gamit kana nga numero. Kung wala na nimo, adto sa imong barangay office uban ang valid ID aron matabangan ka sa staff.') },
    { q: t('Is the wallet real money?', 'Tinuod ba nga kuwarta ang wallet?'),
      a: t('No. Wallet balances, transfers and receipts are a simulation for this prototype. No real funds are moved. Physical cash and goods are handed over by staff at the pickup.',
        'Dili. Ang balanse, pagbalhin ug resibo sa wallet kay simulation lamang. Walay tinuod nga kuwarta nga gibalhin. Ang pisikal nga cash ug butang ihatag sa staff sa pickup.') },
  ];
}

function Question({ q, a }: { q: string; a: string }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={s.question}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen((value) => !value)} style={s.questionRow}>
        <Txt variant="label" style={{ flex: 1 }}>{q}</Txt>
        {open ? <ChevronUp size={20} color={c.muted} /> : <ChevronDown size={20} color={c.muted} />}
      </Pressable>
      {open ? <Txt variant="small">{a}</Txt> : null}
    </View>
  );
}

/** Help center: frequently asked questions, staff support, account recovery and how to reach the barangay office. */
export function HelpCenterScreen() {
  const { t } = useDemo();
  const status = useAccountStatus();
  const linked = canUseRecord(status);
  return (
    <Page title={t('Help center', 'Sentro sa tabang')}>
      <SectionHeader title={t('Frequently asked questions', 'Kasagarang pangutana')} />
      <Card style={{ gap: 0, paddingVertical: 4 }}>
        {questions(t).map((item) => <Question key={item.q} q={item.q} a={item.a} />)}
      </Card>

      <SectionHeader title={t('Get help', 'Pangayo og tabang')} />
      <Card style={{ gap: 14 }}>
        <View style={s.row}>
          <IconCircle icon={Bot} size={40} square />
          <View style={{ flex: 1, gap: 2 }}>
            <Txt variant="label">{t('Ask the assistant', 'Pangutana sa assistant')}</Txt>
            <Txt variant="small">{t('Answers in English or Bisaya. It can pass your question to staff.', 'Tubag sa English o Bisaya. Mapasa niini ang imong pangutana sa staff.')}</Txt>
          </View>
        </View>
        <Button variant="outline" icon={Bot} onPress={() => router.navigate('/(tabs)/help')}>{t('Open the assistant', 'Ablihi ang assistant')}</Button>
        <View style={s.row}>
          <IconCircle icon={Headset} size={40} square tone="green" />
          <View style={{ flex: 1, gap: 2 }}>
            <Txt variant="label">{t('Talk to staff', 'Pakigsulti sa staff')}</Txt>
            <Txt variant="small">{linked
              ? t('Send a message to your barangay office about your case. Staff reply in the app.', 'Pagpadala og mensahe sa imong barangay office bahin sa imong kaso. Motubag ang staff sa app.')
              : t('Available after your account is linked. Until then, ask the assistant or visit your barangay office.', 'Magamit human ma-link ang imong account. Samtang wala pa, pangutana sa assistant o adto sa barangay office.')}</Txt>
          </View>
        </View>
        {linked ? <Button variant="outline" icon={Headset} onPress={() => go('support')}>{t('Talk to staff', 'Pakigsulti sa staff')}</Button> : null}
        <View style={s.row}>
          <IconCircle icon={LifeBuoy} size={40} square tone="amber" />
          <View style={{ flex: 1, gap: 2 }}>
            <Txt variant="label">{t('Account recovery', 'Pagbawi sa account')}</Txt>
            <Txt variant="small">{t('If your record is linked to another number, or you cannot log in.', 'Kung naka-link ang imong rekord sa laing numero, o dili ka maka-log in.')}</Txt>
          </View>
        </View>
        <Button variant="outline" icon={LifeBuoy} onPress={() => router.push('/account-recovery')}>{t('Account recovery', 'Pagbawi sa account')}</Button>
      </Card>

      <SectionHeader title={t('Contact your barangay office', 'Kontaka ang imong barangay office')} />
      <Notice icon={Landmark}>
        {t('For questions about your record, eligibility or a claim, visit your barangay office during office hours and bring a valid ID. GarantiyAid staff never ask for your password or SMS code.',
          'Alang sa pangutana bahin sa imong rekord, eligibility o claim, adto sa imong barangay office sa oras sa opisina ug dad-a ang valid ID. Ang staff sa GarantiyAid dili gayud mangayo sa imong password o SMS code.')}
      </Notice>
    </Page>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  question: { paddingVertical: 12, gap: 8, borderBottomWidth: 1, borderBottomColor: c.outline },
  questionRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 32 },
});
