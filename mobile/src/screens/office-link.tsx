import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { CalendarDays, Landmark, RefreshCw, Send, UserRound } from 'lucide-react-native';
import { router } from 'expo-router';
import { BarangayPicker } from '../barangay-picker';
import { Badge, Button, Card, DetailRow, go, Notice, Page, ScreenIntro, TextLink, Txt, usePullRefresh, TimedNotice } from '../components';
import { ApiRequestError, getOfficeBarangays, getOfficeLink, IS_SHARED_BACKEND, requestOfficeLink, type Barangay, type OfficeLink } from '../api';
import { formatDate } from '../format';
import { isOfficeRecoveryNote, RegistrationRecovery } from '../registration-recovery';
import { useDemo } from '../state';
import type { Translate } from '../format';


function errorText(cause: unknown, t: Translate) {
  if (!(cause instanceof ApiRequestError)) return t('Something went wrong. Try again.', 'Naay sayop. Sulayi pag-usab.');
  switch (cause.code) {
    case 'NETWORK_ERROR': return t('No connection. Check your internet and try again.', 'Walay koneksyon. Susiha ang internet ug sulayi pag-usab.');
    case 'OFFICE_LINK_CHANGED': return t('The office updated your request. Refresh and try again.', 'Gi-update sa opisina ang imong request. I-refresh ug sulayi pag-usab.');
    case 'OFFICE_LINK_ALREADY_LINKED': return t('Your account is already connected. Contact the barangay office to correct your record.', 'Konektado na ang imong account. Kontaka ang barangay office aron matul-id ang rekord.');
    case 'OFFICE_DETAILS_INVALID': return t('The office did not accept your name or birth date. Check your personal information.', 'Wala gidawat sa opisina ang imong ngalan o birthday. Susiha ang imong personal nga impormasyon.');
    case 'OFFICE_LINK_BUSY':
    case 'TOO_MANY_REQUESTS': return t('Too many tries. Wait a few minutes and try again.', 'Daghan na kaayong sulay. Paghulat og pipila ka minuto.');
    case 'VALIDATION_ERROR': return t('Choose your barangay from the list.', 'Pilia ang imong barangay sa listahan.');
    default: return t('The barangay office system cannot be reached right now. Try again later.', 'Dili maabot karon ang sistema sa barangay office. Sulayi unya.');
  }
}

/**
 * Registration status: the account's one request at the barangay/DSWD office, sent automatically after sign-up when
 * the barangay is clear, and followed here until staff link it or send it back for correction.
 */
export function OfficeLinkScreen() {
  const { accessToken, beneficiary, refreshAccount, t } = useDemo();
  const [link, setLink] = useState<OfficeLink | null>(null);
  const [areas, setAreas] = useState<Barangay[] | null>(null);
  const [barangayId, setBarangayId] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const title = t('Registration status', 'Status sa rehistro');

  const load = async () => {
    if (!accessToken) return;
    setLoading(true);
    setError('');
    try {
      const current = await getOfficeLink(accessToken);
      setLink(current);
      // Shared staff backend: the status comes with the profile; keep the signed-in account in step with it.
      if (current.available && current.profile) await refreshAccount(current.profile);
      // There the barangay was chosen at sign-up and is corrected with the personal details, not picked here.
      if (current.available && current.status !== 'linked' && !IS_SHARED_BACKEND) {
        const list = await getOfficeBarangays(accessToken);
        setAreas(list.barangays);
        setBarangayId((chosen) => chosen || current.barangayId || list.suggestedId || '');
      }
    } catch (cause) {
      setError(errorText(cause, t));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(); }, [accessToken]);
  usePullRefresh(load);

  if (!accessToken || !beneficiary) {
    return <Page title={title}><Notice persist>{t('Log in first.', 'Log in una.')}</Notice></Page>;
  }

  const send = async () => {
    if (!barangayId) { setError(t('Choose your barangay from the list.', 'Pilia ang imong barangay sa listahan.')); return; }
    setSending(true);
    setError('');
    try {
      setLink(await requestOfficeLink(accessToken, barangayId));
      setEditing(false);
      setSent(true);
    } catch (cause) {
      setError(errorText(cause, t));
    } finally {
      setSending(false);
    }
  };

  const name = [beneficiary.firstName, beneficiary.middleName, beneficiary.lastName].filter(Boolean).join(' ');
  const status = link?.available ? link.status : null;
  const chosenArea = areas?.find((area) => area.id === (link?.available ? link.barangayId : ''));
  const showForm = !IS_SHARED_BACKEND && (status === 'none' || status === 'rejected' || (status === 'pending' && editing));

  // One request per account, followed here until staff resolve it. "Account linked" reads the same whether staff
  // matched an existing record or registered a new one.
  const intro = {
    none: { tone: 'primary' as const, title: t('Send your registration', 'Ipadala ang imong rehistro'),
      subtitle: t('Choose your barangay. Its office will check whether you already have a record or need a new one.', 'Pilia ang imong barangay. Susihon sa ilang opisina kung naa ka nay rekord o kinahanglan og bag-o.') },
    pending: { tone: 'amber' as const, title: t('Pending review', 'Naghulat sa pagsusi'),
      subtitle: t('Your request was sent to your barangay office. Staff will check whether you already have a record or need a new one.', 'Napadala na ang imong request sa imong barangay office. Susihon sa staff kung naa ka nay rekord o kinahanglan og bag-o.') },
    rejected: { tone: 'amber' as const, title: t('Correction needed', 'Kinahanglan og pagtul-id'),
      subtitle: t('Staff sent your request back. Read their reason, correct your details, and send the same request again.', 'Gibalik sa staff ang imong request. Basaha ang ilang rason, tul-ira ang imong detalye, ug ipadala pag-usab ang mao ra nga request.') },
    linked: { tone: 'green' as const, title: t('Account linked', 'Konektado na ang account'),
      subtitle: t('Your mobile account is now connected to your beneficiary record.', 'Konektado na ang imong mobile account sa imong rekord isip benepisyaryo.') },
  };

  return (
    <Page title={title}>
      {loading ? <Notice persist>{t('Checking with the barangay office…', 'Gisusi sa barangay office…')}</Notice>
        : !link ? (
          <>
            {error ? <Notice tone="error">{error}</Notice> : null}
            <Button icon={RefreshCw} variant="outline" onPress={() => void load()}>{t('Try again', 'Sulayi pag-usab')}</Button>
          </>
        ) : !link.available ? (
          <>
            <ScreenIntro icon={Landmark} title={title} />
            <Notice>{t('Connecting to the barangay office is not available yet. Your account still works as usual.', 'Wala pa magamit ang pagkonektar sa barangay office. Mogana gihapon ang imong account.')}</Notice>
          </>
        ) : IS_SHARED_BACKEND && link.status === 'rejected' && isOfficeRecoveryNote(link.reviewNote) ? (
          <>
            <ScreenIntro icon={Landmark} tone="amber" title={t('Account recovery', 'Pagbawi sa account')} />
            <RegistrationRecovery t={t} />
            <Button icon={RefreshCw} variant="outline" onPress={() => void load()}>{t('Check status', 'Susiha ang status')}</Button>
          </>
        ) : (
          <>
            <ScreenIntro icon={Landmark} tone={intro[link.status].tone} title={intro[link.status].title} subtitle={intro[link.status].subtitle} />
            {sent && link.status === 'pending' ? <TimedNotice when={sent} tone="success">{t('Request sent. We will notify you when staff decide.', 'Napadala na ang request. Pahibaw-an ka namo inig desisyon sa staff.')}</TimedNotice> : null}
            {link.status === 'rejected' ? (
              <Notice tone="warning">{t('Reason from staff: ', 'Rason sa staff: ')}{link.reviewNote || t('No reason was given. Contact your barangay office.', 'Walay rason nga gihatag. Kontaka ang imong barangay office.')}</Notice>
            ) : null}
            {link.status === 'linked' && link.recordActive === false ? (
              <Notice tone="warning">{t('Your office record is not active right now. Contact the barangay office.', 'Dili aktibo karon ang imong rekord sa opisina. Kontaka ang barangay office.')}</Notice>
            ) : null}
            {link.status === 'linked' ? (
              <Notice>{t('Program approval and claim status are separate steps. Follow them on Home.', 'Lahi nga lakang ang pag-aprobar sa programa ug ang status sa claim. Sundi kini sa Home.')}</Notice>
            ) : null}

            <Card style={{ gap: 14 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <Txt variant="label">{t('Details sent to the office', 'Mga detalye nga ipadala sa opisina')}</Txt>
                {link.status === 'pending' ? <Badge>{t('Pending review', 'Naghulat sa pagsusi')}</Badge>
                  : link.status === 'linked' ? <Badge tone="success">{t('Account linked', 'Konektado')}</Badge>
                    : link.status === 'rejected' ? <Badge tone="error">{t('Correction needed', 'Kinahanglan tul-iron')}</Badge> : null}
              </View>
              <DetailRow icon={UserRound} label={t('Name', 'Ngalan')} value={name} />
              <DetailRow icon={CalendarDays} label={t('Birth date', 'Petsa sa pagkatawo')} value={formatDate(beneficiary.birthDate)} />
              {!showForm && chosenArea ? (
                <DetailRow icon={Landmark} label={t('Barangay', 'Barangay')} value={`${chosenArea.barangayName}, ${chosenArea.city}`} />
              ) : null}
              {link.status !== 'linked' ? (
                <TextLink onPress={() => go('edit-profile')}>{t('Name or birth date wrong? Edit personal information', 'Sayop ang ngalan o birthday? Usba ang personal nga impormasyon')}</TextLink>
              ) : null}
            </Card>

            {showForm ? (
              <>
                <BarangayPicker
                  label={t('Your barangay office', 'Imong barangay office')}
                  areas={areas ?? []}
                  value={barangayId}
                  onChange={(id) => { setBarangayId(id); setError(''); }}
                  disabled={!areas?.length}
                />
                {areas && !areas.length ? <Notice tone="warning">{t('The office has not listed any barangays yet.', 'Wala pay barangay nga gilista sa opisina.')}</Notice> : null}
                {error ? <Notice tone="error">{error}</Notice> : null}
                <Button icon={Send} loading={sending} disabled={!barangayId} onPress={() => void send()}>
                  {link.status === 'none' ? t('Send registration', 'Ipadala ang rehistro') : link.status === 'rejected' ? t('Send corrected request', 'Ipadala ang natul-id nga request') : t('Send again', 'Ipadala pag-usab')}
                </Button>
                {editing ? <TextLink onPress={() => setEditing(false)}>{t('Cancel', 'Kanselahon')}</TextLink> : null}
              </>
            ) : (
              <>
                {error ? <Notice tone="error">{error}</Notice> : null}
                {IS_SHARED_BACKEND && link.status === 'rejected' ? (
                  // Saving corrected details resends the same request to the office.
                  <Button icon={Send} onPress={() => router.push('/requests/registration')}>{t('Correct my details', 'Tul-ira ang akong detalye')}</Button>
                ) : null}
                {IS_SHARED_BACKEND && link.status === 'linked' && beneficiary.identityStatus !== 'APPROVED' ? (
                  <Card style={{ gap: 10 }}>
                    <Txt variant="label">{t('Next: verify your identity', 'Sunod: i-verify ang imong identity')}</Txt>
                    <Txt variant="small">{beneficiary.identityStatus === 'MATCHED'
                      ? t('Your selfie matched your ID. Waiting for an administrator to approve it.', 'Nagtugma ang imong selfie ug ID. Naghulat sa administrator nga moaprobar niini.')
                      : t('Your QR pass opens after you verify your identity with your photo ID and a selfie.', 'Maablihan ang imong QR pass human nimo i-verify ang imong identity gamit ang photo ID ug selfie.')}</Txt>
                    <Button onPress={() => router.push('/identity')}>{t('Verify my identity', 'I-verify ang akong identity')}</Button>
                  </Card>
                ) : null}
                {link.status === 'pending' && !IS_SHARED_BACKEND ? (
                  <TextLink onPress={() => setEditing(true)}>{t('Chose the wrong barangay? Change it', 'Sayop ang barangay nga napili? Usba')}</TextLink>
                ) : null}
                <Button icon={RefreshCw} variant="outline" onPress={() => { setSent(false); void load(); }}>{t('Check status', 'Susiha ang status')}</Button>
              </>
            )}
            {!IS_SHARED_BACKEND ? (
              <Txt variant="small" style={{ textAlign: 'center' }}>
                {t('Only your name, birth date and barangay are sent. Your phone number, address and ID stay in this app.',
                  'Ang imong ngalan, birthday ug barangay ra ang ipadala. Ang imong numero, adres ug ID magpabilin niini nga app.')}
              </Txt>
            ) : null}
          </>
        )}
    </Page>
  );
}
