import React, { useEffect, useRef, useState } from 'react';
import { Modal } from 'react-native';
import { router } from 'expo-router';
import { Camera, ScanFace, ShieldCheck } from 'lucide-react-native';
import {
  Badge, Button, Card, Checklist, DetailRow, go, Notice, Page, Row, ScreenIntro, SectionHeader, Txt,
} from '../components';
import {
  ApiRequestError, getBiometrics, hasServerFeature, isLinked, registerFaceForPickup, verifyEnrolledFace, type BiometricOverview,
} from '../api';
import { useDemo } from '../state';
import { formatDateTime, type Translate } from '../format';
import { FACE_MATCH_PROBLEMS, FACE_TRIES_BEFORE_OFFICE, faceProblem, faceProblemText, faceProfileUsable, faceSetupKind, verifyOutcome, type FaceProblem } from '../face-setup';
import { SelfieCamera } from './identity';
import { pickupNeedsFace } from '../status-guide';

const problemOf = (cause: unknown): FaceProblem => cause instanceof ApiRequestError ? faceProblem(cause.code, cause.status, cause.details) : 'other';

const captureTips = (t: Translate) => [
  { icon: 'light' as const, text: t('Stand in a well-lit area', 'Barog sa hayag nga lugar') },
  { icon: 'glasses' as const, text: t('Remove eyeglasses, cap or mask', 'Tanggala ang antipara, kalo o mask') },
  { icon: 'face' as const, text: t('Center your face and look straight at the camera', 'Isentro ang imong nawong ug tan-aw diretso sa camera') },
];

function statusLabel(data: BiometricOverview, t: Translate): { text: string; tone: 'success' | 'warning' | 'error' | 'info' } {
  if (faceProfileUsable(data)) return { text: t('Registered', 'Narehistro'), tone: 'success' };
  switch (data.profile?.status) {
    case undefined: return { text: t('Not registered yet', 'Wala pa marehistro'), tone: 'warning' };
    case 'pending_duplicate_review': return { text: t('Pending review', 'Naghulat sa pagsusi'), tone: 'info' };
    case 'duplicate_blocked': return { text: t('Blocked · contact staff', 'Gibabagan · kontaka ang staff'), tone: 'error' };
    case 'revoked': return { text: t('Consent withdrawn', 'Nabawi ang pagtugot'), tone: 'warning' };
    case 'expired': return { text: t('Expired', 'Na-expire'), tone: 'warning' };
    case 'consent_required': return { text: t('Consent needed', 'Kinahanglan og pagtugot'), tone: 'warning' };
    default: return { text: t('Needs a new capture', 'Kinahanglan og bag-ong kuha'), tone: 'warning' };
  }
}

/** The saved face profile: status, who registered it, when, and its last successful check. */
function SavedFaceCard({ data, t }: { data: BiometricOverview; t: Translate }) {
  const label = statusLabel(data, t);
  const consent = data.consent;
  return <Card style={{ gap: 6 }}>
    <Row gap={8} spread>
      <Txt variant="label">{t('Pickup face profile', 'Face profile para sa pickup')}</Txt>
      <Badge tone={label.tone}>{label.text}</Badge>
    </Row>
    {data.profile ? <>
      <DetailRow label={t('Registered by', 'Nagrehistro')} value={data.profile.enrollmentSource === 'REGISTRATION' ? t('Your registration selfie', 'Imong selfie sa pagrehistro')
        : data.profile.enrollmentSource === 'STAFF' || (!data.profile.enrollmentSource && !data.profile.selfEnrolled) ? t('Barangay staff', 'Barangay staff')
          : t('You, on this app', 'Ikaw, niini nga app')} />
      <DetailRow label={t('Registered on', 'Petsa sa pagrehistro')} value={formatDateTime(data.profile.enrolledAt)} />
      <DetailRow label={t('Last successful check', 'Kataposang malampuson nga pagsusi')} value={data.profile.lastVerifiedAt ? formatDateTime(data.profile.lastVerifiedAt) : t('None yet', 'Wala pa')} />
    </> : null}
    <DetailRow label={t('Face consent', 'Pagtugot sa nawong')} value={consent?.status === 'active' ? `${t('Given · until', 'Gihatag · hangtod')} ${formatDateTime(consent.retentionUntil)}`
      : consent?.status === 'revoked' ? t('Withdrawn', 'Nabawi') : consent?.status === 'expired' ? t('Expired', 'Na-expire') : t('Not given', 'Wala gihatag')} />
    {data.profile && (data.profile.simulated || !data.profile.processorCompatible) ? (
      <Txt variant="small">{t('This saved face cannot be used for checks (older face model or a test). Take a new live selfie.', 'Dili magamit kini nga natipig nga nawong sa pagsusi (daan nga face model o test). Pagkuha og bag-ong live selfie.')}</Txt>
    ) : null}
  </Card>;
}

/**
 * Face setup for pickup (office backend): consent, a guided live capture with the camera, and the saved profile.
 * No ID is uploaded here. The server accepts a first face only for a linked account whose identity it already
 * verified, checks liveness, compares it with that verified identity and screens for duplicates; a replacement goes
 * through the same checks, so a signed-in phone alone cannot swap in another person's face.
 */
export function FaceSetupScreen() {
  const { accessToken, beneficiary, biometrics: data, biometricsLoading, biometricsError, biometricsSaving, refreshBiometrics, giveConsent, overview, wallet, t } = useDemo();
  const [camera, setCamera] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<FaceProblem | null>(null);
  // Failed tries on this visit: after a few, the office is the way forward, not another selfie.
  const [failedTries, setFailedTries] = useState(0);
  const [result, setResult] = useState<'enrolled' | 'review' | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; void refreshBiometrics(); return () => { mounted.current = false; }; }, []);
  const title = t('Face setup for pickup', 'Face setup para sa pickup');

  if (!data) {
    return <Page title={title}>
      {biometricsLoading ? <Notice persist>{t('Loading saved status…', 'Gikuha ang natipig nga kahimtang…')}</Notice>
        : <Notice tone="error">{biometricsError ? t('Face setup status is unavailable. Check your connection and try again.', 'Dili makuha ang kahimtang sa face setup. Susiha ang koneksyon ug sulayi pag-usab.')
          : t('Face setup status is not loaded yet.', 'Wala pa ma-load ang kahimtang sa face setup.')}</Notice>}
      <Button variant="outline" loading={biometricsLoading} onPress={() => void refreshBiometrics()}>{t('Try again', 'Sulayi pag-usab')}</Button>
    </Page>;
  }

  const kind = faceSetupKind(data, isLinked(beneficiary));
  const consentActive = data.consent?.status === 'active';
  const reenroll = !!data.profile;
  const capturing = kind === 'capture' || kind === 'renew' || (kind === 'enrolled' && replacing);

  const start = async () => {
    setProblem(null); setResult(null);
    if (!consentActive) {
      try {
        const saved = await giveConsent({ consentVersion: data.policy.version, retentionUntil: data.policy.retentionUntil, expectedConsentId: data.consent?.id ?? null });
        if (!saved) return;
      } catch (cause) { setProblem(problemOf(cause)); return; }
    }
    setCamera(true);
  };
  const upload = async (uri: string) => {
    setSending(true); setProblem(null);
    try {
      const saved = await registerFaceForPickup(accessToken, { uri, name: 'face.jpg', type: 'image/jpeg' }, { reenroll });
      if (!mounted.current) return;
      setCamera(false); setReplacing(false);
      setResult(saved.duplicateReview.required ? 'review' : 'enrolled');
      await refreshBiometrics();
    } catch (cause) {
      // The office may have saved the face even though its answer did not reach the phone.
      if (cause instanceof ApiRequestError && ['TIMEOUT', 'NETWORK_ERROR'].includes(cause.code)) {
        const latest = await getBiometrics(accessToken).catch(() => null);
        if (latest?.profile && latest.profile.id !== data.profile?.id && ['enrolled', 'pending_duplicate_review'].includes(latest.profile.status)) {
          setCamera(false); setReplacing(false);
          setResult(latest.profile.status === 'enrolled' ? 'enrolled' : 'review');
          await refreshBiometrics();
          return;
        }
      }
      if (!mounted.current) return;
      setCamera(false);
      const found = problemOf(cause);
      setProblem(found);
      if (FACE_MATCH_PROBLEMS.includes(found)) setFailedTries((count) => count + 1);
      if (found === 'changed' || found === 'office') void refreshBiometrics();
    } finally { if (mounted.current) setSending(false); }
  };

  if (camera) {
    return <Modal visible animationType="slide" onRequestClose={() => !sending && setCamera(false)}>
      <SelfieCamera t={t} busy={sending} error="" onCancel={() => !sending && setCamera(false)} onPhoto={(uri) => void upload(uri)}
        busyText={t('Checking your live face… this can take a minute.', 'Gisusi ang imong buhi nga nawong… mahimong molungtad og usa ka minuto.')} />
    </Modal>;
  }

  const shown = problem ? faceProblemText(problem, 'setup', t) : null;
  // The selfie keeps failing against the ID photo, or that photo cannot be used: lead with the office.
  const officeFirst = problem === 'id_unreadable' || problem === 'office' || failedTries >= FACE_TRIES_BEFORE_OFFICE;
  return <Page title={title}>
    <ScreenIntro icon={ScanFace} tone={kind === 'enrolled' ? 'green' : kind === 'office' ? 'amber' : 'primary'}
      title={kind === 'enrolled' ? t('Face setup complete', 'Kompleto na ang face setup') : kind === 'review' ? t('Pending review', 'Naghulat sa pagsusi')
        : kind === 'office' ? t('Face setup at your barangay office', 'Face setup sa imong barangay office') : t('Register your face', 'Irehistro ang imong nawong')}
      subtitle={kind === 'office'
        ? t('This phone cannot register your face yet. Staff register it in person, and it then shows here as complete.',
          'Dili pa makarehistro niini nga phone ang imong nawong. Ang staff ang morehistro sa personal, ug unya makita dinhi nga kompleto na.')
        : t('Staff check this face at pickups that use face verification. Only the camera is used here; you do not upload an ID.',
          'Kini nga nawong ang susihon sa staff sa mga pickup nga naggamit og face verification. Camera ra ang gamiton dinhi; dili ka mag-upload og ID.')} />

    {kind !== 'enrolled' && kind !== 'review' && kind !== 'blocked' && kind !== 'office' ? (pickupNeedsFace(overview, wallet)
      ? <Notice tone="warning">{t('Your assigned pickup checks your face, so finish this before the pickup.', 'Ang imong gi-assign nga pickup mosusi sa imong nawong, busa humana kini sa dili pa ang pickup.')}</Notice>
      : <Txt variant="small">{t('Optional for now: pickups that use only your QR do not need it. You can set it up any time.', 'Opsyonal sa pagkakaron: ang mga pickup nga QR ra ang gamiton dili kinahanglan niini. Mahimo nimo kini i-set up bisan kanus-a.')}</Txt>) : null}
    {result === 'enrolled' ? <Notice tone="success">{t('Face setup complete. Staff match your face at your pickup.', 'Kompleto na ang face setup. Itugma sa staff ang imong nawong sa imong pickup.')}</Notice> : null}
    {result === 'review' ? <Notice tone="warning">{t('Pending review: your face looks like another saved profile, so staff will check it. You get a notice when they decide.',
      'Naghulat sa pagsusi: susama ang imong nawong sa laing natipig nga profile, busa susihon kini sa staff. Makadawat ka og pahibalo inig desisyon nila.')}</Notice> : null}
    {shown ? <Card style={{ gap: 8 }}>
      <Badge tone={problem === 'near_match' || problem === 'outage' || problem === 'busy' ? 'warning' : 'error'}>{shown.title}</Badge>
      <Txt variant="small">{shown.next}</Txt>
    </Card> : null}
    {officeFirst && kind !== 'office' ? <OfficeStep t={t} tries={failedTries} /> : null}

    <SavedFaceCard data={data} t={t} />

    {kind === 'link' ? <NextStep t={t} text={t('Face setup opens after your barangay office links your account to your beneficiary record.',
      'Maablihan ang face setup human i-link sa barangay office ang imong account sa imong rekord isip benepisyaryo.')}
      action={{ label: t('Open registration status', 'Ablihi ang status sa rehistro'), go: () => router.push('/office-link') }} /> : null}
    {kind === 'identity' ? <NextStep t={t} text={t('Your identity must be verified before you can register your face on the phone. Or ask your barangay facilitator to register your face in person.',
      'Kinahanglan ma-verify una ang imong identity sa dili pa ka makarehistro sa imong nawong sa phone. O pangayo sa barangay facilitator nga irehistro ang imong nawong sa personal.')}
      action={{ label: t('Verify my identity', 'I-verify ang akong identity'), go: () => router.push('/identity') }} /> : null}
    {kind === 'inactive' ? <NextStep t={t} text={t('Your beneficiary record is not active. Contact your barangay office.', 'Dili aktibo ang imong rekord isip benepisyaryo. Kontaka ang imong barangay office.')} /> : null}
    {kind === 'office' ? <OfficeStep t={t} tries={failedTries} onRefresh={() => void refreshBiometrics()} refreshing={biometricsLoading} /> : null}
    {kind === 'service' ? <NextStep t={t} text={t('Face registration on the phone is not available right now. Try again later, or ask your barangay facilitator to register your face in person.',
      'Dili magamit karon ang pagrehistro sa nawong sa phone. Sulayi unya, o pangayo sa barangay facilitator nga irehistro ang imong nawong sa personal.')} /> : null}
    {kind === 'review' ? <NextStep t={t} text={t('Staff are checking your face setup because it looks like another saved profile. Wait for their decision; you get a notice.',
      'Gisusi sa staff ang imong face setup kay susama kini sa laing natipig nga profile. Hulata ang ilang desisyon; makadawat ka og pahibalo.')} /> : null}
    {kind === 'blocked' ? <NextStep t={t} text={t('This face setup was blocked by staff. Visit your barangay office.', 'Gibabagan sa staff kini nga face setup. Adto sa imong barangay office.')} /> : null}

    {capturing ? <>
      <SectionHeader title={t('Before you start', 'Sa dili pa magsugod')} />
      <Card style={{ gap: 10 }}>
        <Txt variant="label">{t('Face consent', 'Pagtugot sa nawong')}</Txt>
        <Txt variant="small">{t('Your live selfie is checked for a live person and compared with your verified identity. Only an encrypted face template is kept; the photo is not stored. Staff use it to check you at pickups.',
          'Susihon ang imong live selfie kung buhi nga tawo ug ikumpara sa imong verified nga identity. Encrypted nga face template ra ang itipig; dili itipig ang litrato. Gamiton kini sa staff sa pagsusi nimo sa mga pickup.')}</Txt>
        <Txt variant="small">{consentActive
          ? `${t('Consent given. Kept until', 'Gihatag ang pagtugot. Itipig hangtod')} ${formatDateTime(data.consent!.retentionUntil)}.`
          : `${t('By continuing you agree. Kept until', 'Kung mopadayon ka, mouyon ka. Itipig hangtod')} ${formatDateTime(data.policy.retentionUntil)}. ${t('You can withdraw it in Security & Privacy.', 'Mabawi nimo kini sa Seguridad ug Privacy.')}`}</Txt>
        <Checklist items={captureTips(t)} />
      </Card>
      <Txt variant="small">{t('Your selfie is compared with the photo on the ID used to verify you.', 'Ang imong selfie gitandi sa litrato sa ID nga gigamit sa pag-verify nimo.')}</Txt>
      <Button icon={Camera} variant={officeFirst ? 'outline' : 'primary'} loading={biometricsSaving} disabled={sending} onPress={() => void start()}>
        {problem && consentActive ? t('Retry', 'Sulayi pag-usab') : reenroll ? t('Take a new live selfie', 'Pagkuha og bag-ong live selfie') : consentActive ? t('Take a live selfie', 'Pagkuha og live selfie') : t('Agree and take a live selfie', 'Mouyon ug pagkuha og live selfie')}
      </Button>
      {replacing ? <Button variant="ghost" onPress={() => { setReplacing(false); setProblem(null); }}>{t('Keep my registered face', 'Ipabilin ang akong narehistro nga nawong')}</Button> : null}
    </> : null}

    {kind === 'enrolled' && !replacing ? <>
      <Button icon={ShieldCheck} onPress={() => router.push('/face/verify')}>{t('Verify my face', 'I-verify ang akong nawong')}</Button>
      <Button variant="ghost" onPress={() => { setProblem(null); setResult(null); setReplacing(true); }}>{t('Replace my registered face', 'Ilisan ang akong narehistro nga nawong')}</Button>
      <Txt variant="small">{t('A replacement must also pass the live check and match your verified identity.', 'Ang ilis kinahanglan usab mopasar sa live check ug motugma sa imong verified nga identity.')}</Txt>
    </> : null}

    {kind !== 'office' ? <Button variant="outline" loading={biometricsLoading} disabled={sending} onPress={() => void refreshBiometrics()}>{t('Refresh status', 'I-refresh ang kahimtang')}</Button> : null}
  </Page>;
}

/** Face registration with the barangay facilitator: what to bring, and a way to reach staff from the app. */
function OfficeStep({ t, tries, onRefresh, refreshing }: { t: Translate; tries: number; onRefresh?: () => void; refreshing?: boolean }) {
  return <Card style={{ gap: 10 }}>
    <Txt variant="label">{t('Register your face at your barangay office', 'Irehistro ang imong nawong sa imong barangay office')}</Txt>
    <Txt variant="small">{tries >= FACE_TRIES_BEFORE_OFFICE
      ? t('Your selfie did not match the photo on your ID after several tries. That ID photo may be small or unclear. Your barangay facilitator can register your face in person with a live photo.',
        'Wala motugma ang imong selfie sa litrato sa imong ID human sa pipila ka pagsulay. Basin gamay o dili klaro kana nga litrato sa ID. Ang barangay facilitator makarehistro sa imong nawong sa personal gamit ang live nga litrato.')
      : t('Why: your phone selfie is checked against the photo on the ID used to verify you. That photo was never matched to your face, cannot be read, or too many tries failed, so a person has to confirm it is you.',
        'Nganong: ang imong selfie sa phone gitandi sa litrato sa ID nga gigamit sa pag-verify nimo. Kana nga litrato wala pa matugma sa imong nawong, dili mabasa, o daghan na ang napakyas nga pagsulay, busa kinahanglan nga tawo ang mokumpirma nga ikaw kini.')}</Txt>
    <Txt variant="label">{t('At the office', 'Sa opisina')}</Txt>
    <Txt variant="small">{t('1. Bring a valid ID. 2. Staff take a live photo of you in Biometric records. 3. This screen then shows "Face setup complete". It is the same face profile staff check at pickups.',
      '1. Pagdala og valid ID. 2. Kuhaan ka sa staff og live nga litrato sa Biometric records. 3. Unya kini nga screen magpakita og "Kompleto na ang face setup". Kini ang parehas nga face profile nga susihon sa staff sa mga pickup.')}</Txt>
    <Txt variant="small">{t('Staff already see your phone attempts on their system, so you do not need to explain them.', 'Makita na sa staff sa ilang sistema ang imong mga pagsulay sa phone, busa dili na nimo kinahanglan ipasabot.')}</Txt>
    <Button onPress={() => go('support')}>{t('Talk to staff', 'Pakigsulti sa staff')}</Button>
    {onRefresh ? <Button variant="outline" loading={refreshing} onPress={onRefresh}>{t('I registered at the office · Refresh', 'Nakarehistro na ko sa opisina · I-refresh')}</Button> : null}
  </Card>;
}

function NextStep({ t, text, action }: { t: Translate; text: string; action?: { label: string; go: () => void } }) {
  return <Card style={{ gap: 10 }}>
    <Txt variant="label">{t('Next step', 'Sunod nga lakang')}</Txt>
    <Txt variant="small">{text}</Txt>
    {action ? <Button variant="outline" onPress={action.go}>{action.label}</Button> : null}
  </Card>;
}

/**
 * Verify Face: a fresh live capture checked one-to-one against the enrolled face profile, the same profile staff
 * check at a pickup. Offered only when the office server advertises `face_verification`.
 */
export function VerifyFaceScreen() {
  const { accessToken, biometrics: data, biometricsLoading, refreshBiometrics, t } = useDemo();
  const [camera, setCamera] = useState(false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<FaceProblem | null>(null);
  const [verifiedAt, setVerifiedAt] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; void refreshBiometrics(); return () => { mounted.current = false; }; }, []);
  const title = t('Verify my face', 'I-verify ang akong nawong');
  const openSetup = () => router.replace({ pathname: '/flow/[step]', params: { step: 'capture' } });

  if (!hasServerFeature('face_verification')) {
    return <Page title={title}>
      <ScreenIntro iconName="info" tone="neutral" title={t('Face check on the phone is not available yet', 'Dili pa magamit ang pagsusi sa nawong sa phone')}
        subtitle={t('Your barangay office system does not offer it yet. At pickup, the facilitator checks your face against the same registered profile.',
          'Wala pa kini sa sistema sa imong barangay office. Sa pickup, susihon sa facilitator ang imong nawong batok sa parehas nga narehistro nga profile.')} />
      <Button onPress={openSetup}>{t('Open face setup', 'Ablihi ang face setup')}</Button>
    </Page>;
  }
  if (!data) {
    return <Page title={title}>
      <Notice persist>{t('Loading saved status…', 'Gikuha ang natipig nga kahimtang…')}</Notice>
      <Button variant="outline" loading={biometricsLoading} onPress={() => void refreshBiometrics()}>{t('Try again', 'Sulayi pag-usab')}</Button>
    </Page>;
  }
  if (!faceProfileUsable(data)) {
    const missing = faceProblemText(data.consent?.status === 'active' || !data.profile ? 'no_profile' : 'consent', 'verify', t);
    return <Page title={title}>
      <ScreenIntro iconName="lock" tone="amber" title={missing.title} subtitle={missing.next} />
      <Button onPress={openSetup}>{t('Open face setup', 'Ablihi ang face setup')}</Button>
    </Page>;
  }

  const check = async (uri: string) => {
    setSending(true); setProblem(null);
    try {
      const result = await verifyEnrolledFace(accessToken, { uri, name: 'face.jpg', type: 'image/jpeg' });
      if (!mounted.current) return;
      setCamera(false);
      const failed = verifyOutcome(result);
      if (failed) setProblem(failed);
      else { setVerifiedAt(result.verifiedAt ?? new Date().toISOString()); void refreshBiometrics(); }
    } catch (cause) {
      if (!mounted.current) return;
      setCamera(false);
      setProblem(problemOf(cause));
    } finally { if (mounted.current) setSending(false); }
  };

  if (camera) {
    return <Modal visible animationType="slide" onRequestClose={() => !sending && setCamera(false)}>
      <SelfieCamera t={t} busy={sending} error="" onCancel={() => !sending && setCamera(false)} onPhoto={(uri) => void check(uri)}
        busyText={t('Checking your face… this can take a minute.', 'Gisusi ang imong nawong… mahimong molungtad og usa ka minuto.')} />
    </Modal>;
  }
  if (verifiedAt) {
    return <Page title={title}>
      <ScreenIntro iconName="check" tone="green" title={t('Face verified', 'Na-verify ang nawong')}
        subtitle={`${t('Your live face matched your registered face profile.', 'Mitugma ang imong buhi nga nawong sa imong narehistro nga face profile.')} ${formatDateTime(verifiedAt)}`} />
      <Button onPress={() => router.back()}>{t('Done', 'Human na')}</Button>
    </Page>;
  }
  if (problem) {
    const shown = faceProblemText(problem, 'verify', t);
    const setupFirst = problem === 'no_profile' || problem === 'consent' || problem === 'identity';
    return <Page title={title}>
      <ScreenIntro iconName="alert" tone={problem === 'outage' || problem === 'busy' ? 'amber' : 'error'} title={shown.title} subtitle={shown.next} />
      {setupFirst ? <Button onPress={openSetup}>{t('Open face setup', 'Ablihi ang face setup')}</Button>
        : <Button icon={Camera} onPress={() => { setProblem(null); setCamera(true); }}>{t('Try again', 'Sulayi pag-usab')}</Button>}
      <Button variant="ghost" onPress={() => router.back()}>{t('Back', 'Balik')}</Button>
    </Page>;
  }
  return <Page title={title}>
    <ScreenIntro icon={ShieldCheck} title={t('Check your registered face', 'Susiha ang imong narehistro nga nawong')}
      subtitle={t('Take a fresh live selfie. It is compared only with your registered face profile, the same one staff check at pickup.',
        'Pagkuha og bag-ong live selfie. Ikumpara ra kini sa imong narehistro nga face profile, ang parehas nga susihon sa staff sa pickup.')} />
    <Card><Checklist items={captureTips(t)} /></Card>
    <Button icon={Camera} onPress={() => setCamera(true)}>{t('Start face check', 'Sugdi ang pagsusi sa nawong')}</Button>
  </Page>;
}
