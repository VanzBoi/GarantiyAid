import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { CalendarDays, Landmark, RefreshCw, Send, UserRound } from 'lucide-react-native';
import { BarangayPicker } from '../barangay-picker';
import { Badge, Button, Card, DetailRow, go, Notice, Page, ScreenIntro, TextLink, Txt } from '../components';
import { ApiRequestError, getOfficeBarangays, getOfficeLink, requestOfficeLink, type Barangay, type OfficeLink } from '../api';
import { formatDate } from '../format';
import { useDemo } from '../state';

type Translate = (en: string, bs: string) => string;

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

/** Connects this account to the person's record at the barangay/DSWD office, so staff can match them to it. */
export function OfficeLinkScreen() {
  const { accessToken, beneficiary, t } = useDemo();
  const [link, setLink] = useState<OfficeLink | null>(null);
  const [areas, setAreas] = useState<Barangay[] | null>(null);
  const [barangayId, setBarangayId] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const title = t('Barangay office record', 'Rekord sa barangay office');

  const load = async () => {
    if (!accessToken) return;
    setLoading(true);
    setError('');
    try {
      const current = await getOfficeLink(accessToken);
      setLink(current);
      if (current.available && current.status !== 'linked') {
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

  if (!accessToken || !beneficiary) {
    return <Page title={title}><Notice>{t('Log in first.', 'Log in una.')}</Notice></Page>;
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
  const showForm = status === 'none' || status === 'rejected' || (status === 'pending' && editing);

  const intro = {
    none: { tone: 'primary' as const, title: t('Connect to your office record', 'Ikonektar sa imong rekord sa opisina'),
      subtitle: t('Barangay staff match this account to your record in their system, so nobody is listed twice.', 'Ipares sa barangay staff kini nga account sa imong rekord sa ilang sistema, aron walay madoble.') },
    pending: { tone: 'amber' as const, title: t('Waiting for staff review', 'Naghulat sa pagsusi sa staff'),
      subtitle: t('Staff will check your name and birth date against their records. This can take a few days.', 'Susihon sa staff ang imong ngalan ug birthday sa ilang rekord. Mahimong molungtad og pipila ka adlaw.') },
    rejected: { tone: 'amber' as const, title: t('Please correct your request', 'Palihug tul-ira ang imong request'),
      subtitle: t('Staff could not match your request yet. Read their note below.', 'Wala pa ma-match sa staff ang imong request. Basaha ang ilang mensahe sa ubos.') },
    linked: { tone: 'green' as const, title: t('Connected to your office record', 'Konektado na sa imong rekord sa opisina'),
      subtitle: t('Staff confirmed that this account is yours.', 'Gikumpirma sa staff nga imo kini nga account.') },
  };

  return (
    <Page title={title}>
      {loading ? <Notice>{t('Checking with the barangay office…', 'Gisusi sa barangay office…')}</Notice>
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
        ) : (
          <>
            <ScreenIntro icon={Landmark} tone={intro[link.status].tone} title={intro[link.status].title} subtitle={intro[link.status].subtitle} />
            {sent && link.status === 'pending' ? <Notice tone="success">{t('Request sent. We will show the result here.', 'Napadala na ang request. Ipakita namo dinhi ang resulta.')}</Notice> : null}
            {link.status === 'rejected' && link.reviewNote ? (
              <Notice tone="warning">{t('Note from staff: ', 'Mensahe sa staff: ')}{link.reviewNote}</Notice>
            ) : null}
            {link.status === 'linked' && link.recordActive === false ? (
              <Notice tone="warning">{t('Your office record is not active right now. Contact the barangay office.', 'Dili aktibo karon ang imong rekord sa opisina. Kontaka ang barangay office.')}</Notice>
            ) : null}

            <Card style={{ gap: 14 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <Txt variant="label">{t('Details sent to the office', 'Mga detalye nga ipadala sa opisina')}</Txt>
                {link.status === 'pending' ? <Badge>{t('Pending', 'Naghulat')}</Badge>
                  : link.status === 'linked' ? <Badge tone="success">{t('Linked', 'Konektado')}</Badge>
                    : link.status === 'rejected' ? <Badge tone="error">{t('Needs correction', 'Kinahanglan tul-iron')}</Badge> : null}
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
                  {link.status === 'none' ? t('Send request', 'Ipadala ang request') : t('Send again', 'Ipadala pag-usab')}
                </Button>
                {editing ? <TextLink onPress={() => setEditing(false)}>{t('Cancel', 'Kanselahon')}</TextLink> : null}
              </>
            ) : (
              <>
                {error ? <Notice tone="error">{error}</Notice> : null}
                {link.status === 'pending' ? (
                  <TextLink onPress={() => setEditing(true)}>{t('Chose the wrong barangay? Change it', 'Sayop ang barangay nga napili? Usba')}</TextLink>
                ) : null}
                <Button icon={RefreshCw} variant="outline" onPress={() => { setSent(false); void load(); }}>{t('Check status', 'Susiha ang status')}</Button>
              </>
            )}
            <Txt variant="small" style={{ textAlign: 'center' }}>
              {t('Only your name, birth date and barangay are sent. Your phone number, address and ID stay in this app.',
                'Ang imong ngalan, birthday ug barangay ra ang ipadala. Ang imong numero, adres ug ID magpabilin niini nga app.')}
            </Txt>
          </>
        )}
    </Page>
  );
}
