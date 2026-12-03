import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Linking, Pressable, StyleSheet, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Camera, FileText, IdCard, ScanFace, ShieldCheck } from 'lucide-react-native';
import { Badge, Button, Card, Notice, Page, ScreenIntro, Txt, flow, TimedNotice } from '../components';
import { cropSelfie } from '../image-crop';
import {
  ApiRequestError, IS_SHARED_BACKEND, getCurrentBeneficiary, isLinked, rateLimitWait, submitIdentity, verifyEnrolledFace, type BeneficiaryDocument,
} from '../api';
import { documentTypeForId } from '../id-types';
import { useAccountStatus, useDemo } from '../state';
import { faceProfileSaved, identityGuide, pickupStep, registrationGuide } from '../status-guide';
import { StatusCard } from '../status-card';
import { colors as c } from '../theme';
import type { Translate } from '../format';
import { friendlyError } from '../errors';


/** Photo IDs the identity check accepts: an ID with a portrait, saved as JPEG or PNG, not rejected or replaced. */
export function usableIdDocuments(documents: BeneficiaryDocument[] | null) {
  return (documents ?? []).filter((item) => ['valid_id', 'pwd_id', 'senior_citizen_id'].includes(item.docType)
    && ['image/jpeg', 'image/png'].includes(item.mimeType) && !['rejected', 'superseded'].includes(item.status.toLowerCase()));
}

function errorText(cause: unknown, t: Translate) {
  if (!(cause instanceof ApiRequestError)) return t('Something went wrong. Try again.', 'Naay sayop. Sulayi pag-usab.');
  switch (cause.code) {
    case 'NETWORK_ERROR': return t('No connection. Check your internet and try again.', 'Walay koneksyon. Susiha ang internet ug sulayi pag-usab.');
    case 'TIMEOUT': return t('The face check took too long. Wait a minute, then take the selfie again.', 'Dugay kaayo ang pagsusi sa nawong. Paghulat og usa ka minuto, unya kuhai pag-usab og selfie.');
    case 'BIOMETRIC_SERVICE_UNAVAILABLE': case 'REAL_FACE_SERVICE_REQUIRED': return t('The face check service is unavailable right now. Try again later; your status has not changed.', 'Dili magamit karon ang face check service. Sulayi unya; wala nausab ang imong status.');
    case 'ID_PORTRAIT_UNREADABLE': return t('The face on your photo ID could not be read. Send a clear photo of the front of your ID.', 'Wala mabasa ang nawong sa imong photo ID. Ipadala ang klaro nga litrato sa atubangan sa imong ID.');
    case 'CONSENT_REQUIRED': return t('Give your consent first, then take the selfie.', 'Hatagi una og consent, unya kuhai og selfie.');
    case 'ID_REQUIRED': case 'ID_IMAGE_REQUIRED': return t('Use a photo of the front of your ID (JPEG or PNG).', 'Gamita ang litrato sa atubangan sa imong ID (JPEG o PNG).');
    case 'SELFIE_REQUIRED': return t('Take a selfie first.', 'Kuhai una og selfie.');
    case 'IDENTITY_REVIEW_CHANGED': return t('Your identity check changed. Pull to refresh and try again.', 'Nausab ang imong identity check. I-refresh ug sulayi pag-usab.');
    default: return friendlyError(cause, t);
  }
}

/**
 * Shared staff backend: before a claim pass, the person proves who they are with their photo ID and a live selfie.
 * The office's face service compares them; a match verifies the identity at once (APPROVED). Accounts that were
 * waiting for an administrator before that change show MATCHED until the Admin decides.
 */
export function IdentityScreen() {
  const {
    accessToken, beneficiary, documents, documentsLoading, refreshDocuments, submitDocument, biometrics, biometricsSaving,
    refreshBiometrics, giveConsent, registration, refreshAccount, wallet, overview, refreshWallet, refreshOverview, t,
  } = useDemo();
  const account = useAccountStatus();
  const [chosenId, setChosenId] = useState('');
  const [uploading, setUploading] = useState(false);
  const [selfieOpen, setSelfieOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [registeringFace, setRegisteringFace] = useState(false);
  const [faceVerified, setFaceVerified] = useState(false);
  // The office's identity check takes only a consent the beneficiary gave in this app. A consent the facilitator
  // recorded on the web still shows as active here, so the check asks for the beneficiary's own agreement.
  const [ownConsentNeeded, setOwnConsentNeeded] = useState(false);
  const title = t('Verify your identity', 'I-verify ang imong identity');
  const linked = isLinked(beneficiary);
  const status = beneficiary?.identityStatus ?? 'REQUIRED';

  useEffect(() => {
    if (!accessToken || !linked) return;
    void refreshDocuments();
    void refreshBiometrics();
  }, [accessToken, linked]);

  const approved = status === 'APPROVED';
  const ids = usableIdDocuments(documents).filter(item => !approved || item.status.toLowerCase() === 'accepted');
  const selectedId = ids.find((item) => item.id === chosenId) ?? ids[0] ?? null;
  const consent = biometrics?.consent?.status === 'active' ? biometrics.consent : null;

  const checkStatus = async () => {
    if (!accessToken) return;
    setChecking(true);
    setError('');
    try { await refreshAccount(await getCurrentBeneficiary(accessToken)); }
    catch (cause) { setError(errorText(cause, t)); }
    finally { setChecking(false); }
  };
  // Staff decide some steps on the web app: read the saved status when this screen opens and when the app comes back to
  // the front, and the pickups that decide the QR step once the identity is approved.
  const refreshNow = useRef(checkStatus);
  refreshNow.current = checkStatus;
  const lastRefresh = useRef(0);
  const refreshAll = useCallback(() => {
    // At most every 10 s, so switching screens quickly does not use up the server's request quota.
    if (!accessToken || !linked || Date.now() - lastRefresh.current < 10_000 || rateLimitWait() > 0) return;
    lastRefresh.current = Date.now();
    void refreshNow.current();
    void refreshWallet();
    void refreshOverview();
  }, [accessToken, linked]);
  useFocusEffect(useCallback(() => {
    refreshAll();
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') refreshAll(); });
    return () => subscription.remove();
  }, [refreshAll]));

  if (!IS_SHARED_BACKEND || !accessToken || !beneficiary) {
    return <Page title={title}><Notice persist>{t('Identity checks are done by your barangay office.', 'Ang barangay office ang mosusi sa imong identity.')}</Notice></Page>;
  }
  if (!linked) {
    const registrationStep = registrationGuide(account, t);
    return (
      <Page title={title}>
        <Notice>{t('You can verify your identity after your barangay office links your registration to your beneficiary record.', 'Maka-verify ka sa imong identity human i-link sa barangay office ang imong rehistro sa imong rekord isip benepisyaryo.')}</Notice>
        {registrationStep ? <StatusCard guide={registrationStep} t={t} label={t('REGISTRATION STATUS', 'KAHIMTANG SA REHISTRO')} onRefresh={() => void checkStatus()} refreshing={checking} /> : null}
      </Page>
    );
  }
  if (approved && !registeringFace) {
    const enrolled = biometrics?.profile?.status === 'enrolled' && biometrics.profile.processorCompatible;
    if (selfieOpen) return <SelfieCamera t={t} busy={sending} error={error} onCancel={() => setSelfieOpen(false)} onPhoto={(uri) => {
      void (async () => {
        setSending(true);
        setError('');
        try {
          await verifyEnrolledFace(accessToken, { uri, name: 'selfie.jpg', type: 'image/jpeg' });
          setFaceVerified(true);
          setSelfieOpen(false);
          await refreshBiometrics();
        } catch (cause) { setError(errorText(cause, t)); }
        finally { setSending(false); }
      })();
    }} />;
    const pickup = pickupStep({ wallet, overview, faceSaved: faceProfileSaved(biometrics) }, t);
    return (
      <Page title={title}>
        <StatusCard guide={identityGuide(status, t)} t={t} />
        {/* The QR step follows the pickup the office actually assigned: a QR, a face check, an ID check, or none yet. */}
        <StatusCard guide={pickup} t={t} label={t('YOUR PICKUP', 'IMONG PICKUP')} />
        {faceVerified && <TimedNotice when={faceVerified} tone="success">{t('Live face verified.', 'Naverify ang live nga nawong.')}</TimedNotice>}
        {biometrics?.mobileFaceCapture ? <Button icon={Camera} variant="outline" onPress={() => {
          setError('');
          setFaceVerified(false);
          if (enrolled) setSelfieOpen(true);
          else setRegisteringFace(true);
        }}>{enrolled ? t('Verify my face', 'I-verify ang akong nawong') : t('Register my face', 'Irehistro ang akong nawong')}</Button>
          // The office backend: the face for pickups is set up and checked on its own camera-only screen.
          : <Button icon={ScanFace} variant="outline" onPress={() => flow('capture')}>
            {faceProfileSaved(biometrics) ? t('Open face setup', 'Ablihi ang face setup') : t('Register my face', 'Irehistro ang akong nawong')}</Button>}
      </Page>
    );
  }
  if (status === 'MATCHED') {
    return (
      <Page title={title}>
        <StatusCard guide={identityGuide(status, t)} t={t} onRefresh={() => void checkStatus()} refreshing={checking} />
        {error ? <Notice tone="error">{error}</Notice> : null}
      </Page>
    );
  }

  const uploadSignUpPhoto = async () => {
    const photo = registration.idPhoto;
    if (!photo) return;
    setUploading(true);
    setError('');
    try {
      const saved = await submitDocument({ ...photo, lastModified: Date.now() }, documentTypeForId(registration.idType, true));
      if (saved) setChosenId(saved.id);
    } catch (cause) { setError(errorText(cause, t)); }
    finally { setUploading(false); }
  };

  const sendSelfie = async (uri: string) => {
    if (!selectedId || !consent) return;
    setSending(true);
    setError('');
    try {
      const result = await submitIdentity(accessToken, { documentId: selectedId.id, consentId: consent.id, selfie: { uri, name: 'selfie.jpg', type: 'image/jpeg' } });
      setSelfieOpen(false);
      await refreshAccount({ ...beneficiary, identityStatus: result.identityStatus, identityNote: result.identityNote });
      await refreshBiometrics();
      setRegisteringFace(false);
    } catch (cause) {
      // The office may have saved the check even though its answer did not reach the phone: read the saved status.
      if (cause instanceof ApiRequestError && ['TIMEOUT', 'NETWORK_ERROR'].includes(cause.code)) {
        const saved = await getCurrentBeneficiary(accessToken).catch(() => null);
        if (saved && saved.identityStatus && saved.identityStatus !== beneficiary.identityStatus) {
          setSelfieOpen(false);
          await refreshAccount(saved);
          return;
        }
      }
      if (cause instanceof ApiRequestError && cause.code === 'CONSENT_REQUIRED' && consent) {
        setSelfieOpen(false);
        setOwnConsentNeeded(true);
        setError(t('Your consent was recorded by staff. Agree in step 2 yourself, then take the selfie again.', 'Ang imong pagtugot girekord sa staff. Ikaw mismo ang mouyon sa lakang 2, unya kuhai pag-usab og selfie.'));
      } else setError(errorText(cause, t));
    }
    finally { setSending(false); }
  };
  const faceSaved = !!biometrics?.profile && ['enrolled', 'pending_duplicate_review'].includes(biometrics.profile.status);

  if (selfieOpen) return <SelfieCamera t={t} busy={sending} error={error} onCancel={() => setSelfieOpen(false)} onPhoto={(uri) => void sendSelfie(uri)} />;

  const pngOrJpeg = registration.idPhoto && /\.(jpe?g|png)$/i.test(registration.idPhoto.name);
  return (
    <Page title={registeringFace ? t('Register my face', 'Irehistro ang akong nawong') : title}>
      {registeringFace ? (
        <ScreenIntro icon={ScanFace} tone="primary" title={t('Register my face', 'Irehistro ang akong nawong')}
          subtitle={t('Your QR pass opens after your barangay office confirms you are the person on your photo ID.', 'Maablihan ang imong QR pass human makumpirma sa barangay office nga ikaw ang tawo sa imong photo ID.')} />
      ) : (
        <StatusCard guide={identityGuide(status, t)} t={t} extra={status !== 'CORRECTION' ? (faceProfileSaved(biometrics) ? <Notice>
          {t('Your face setup for pickup is complete. This identity check is separate: when your live selfie matches your photo ID, your identity is verified right away.',
            'Kompleto na ang imong face setup para sa pickup. Lahi kini nga identity check: kung motugma ang imong live selfie sa imong photo ID, ma-verify dayon ang imong identity.')}
        </Notice> : null) : <>
          {beneficiary.identityNote ? <Notice tone="warning">{t('Reason: ', 'Rason: ')}{beneficiary.identityNote}</Notice> : null}
          <Notice>{t('Resubmit: a clear photo of the front of your photo ID and a new live selfie, in good light, without a mask, cap or sunglasses.',
            'I-resubmit: klaro nga litrato sa atubangan sa imong photo ID ug bag-ong live selfie, sa hayag nga lugar, walay mask, kalo o sunglasses.')}</Notice>
        </>} />
      )}

      {/* 1. Photo ID */}
      <Card style={{ gap: 12 }}>
        <View style={s.stepRow}>
          <IdCard size={20} color={c.primary} />
          <Txt variant="label" style={{ flex: 1 }}>{t('1. Photo of your ID', '1. Litrato sa imong ID')}</Txt>
          {selectedId ? <Badge tone="success">{t('Ready', 'Andam')}</Badge> : null}
        </View>
        {ids.length > 1 ? ids.map((item) => (
          <Pressable key={item.id} accessibilityRole="radio" accessibilityState={{ checked: item.id === selectedId?.id }} onPress={() => setChosenId(item.id)}
            style={[s.option, item.id === selectedId?.id && s.optionOn]}>
            <FileText size={18} color={c.primary} />
            <Txt style={{ flex: 1 }} numberOfLines={1}>{item.originalName}</Txt>
          </Pressable>
        )) : selectedId ? <Txt variant="small">{selectedId.originalName}</Txt> : null}
        {!selectedId && documentsLoading ? <ActivityIndicator color={c.primary} /> : null}
        {!selectedId && !documentsLoading ? (
          pngOrJpeg ? (
            <>
              <Txt variant="small">{t('Your ID photo is on this phone and has not been sent yet.', 'Naa niini nga phone ang litrato sa imong ID ug wala pa kini mapadala.')}</Txt>
              <Button loading={uploading} onPress={() => void uploadSignUpPhoto()}>{t('Send this ID photo', 'Ipadala kini nga litrato sa ID')}</Button>
              <Button variant="ghost" disabled={uploading} onPress={() => flow('id-camera')}>{t('Take a new photo', 'Kuhai og bag-ong litrato')}</Button>
            </>
          ) : (
            <>
              <Txt variant="small">{t('Take a clear photo of the front of your ID, where your face is.', 'Kuhai og klaro nga litrato ang atubangan sa imong ID, diin naa ang imong nawong.')}</Txt>
              <Button icon={Camera} onPress={() => flow('id-camera')}>{t('Take ID photo', 'Kuhai og litrato ang ID')}</Button>
            </>
          )
        ) : null}
      </Card>

      {/* 2. Consent */}
      <Card style={{ gap: 12 }}>
        <View style={s.stepRow}>
          <ShieldCheck size={20} color={c.primary} />
          <Txt variant="label" style={{ flex: 1 }}>{t('2. Your consent', '2. Imong pagtugot')}</Txt>
          {consent && !ownConsentNeeded ? <Badge tone="success">{t('Given', 'Gihatag')}</Badge> : null}
        </View>
        <Txt variant="small">{t('Your selfie is compared with the photo on your ID to confirm it is you. You can withdraw consent later in Security & Privacy.', 'Ikumpara ang imong selfie sa litrato sa imong ID aron makumpirma nga ikaw kini. Mahimo nimong bawion ang pagtugot unya sa Seguridad ug Privacy.')}</Txt>
        {ownConsentNeeded && faceSaved ? <Notice tone="warning">{t('Your barangay facilitator already saved your face. On this office system, agreeing here replaces the consent they recorded, so the facilitator saves your face again at your next visit.',
          'Natipig na sa barangay facilitator ang imong nawong. Niini nga sistema sa opisina, kung mouyon ka dinhi, mapulihan ang pagtugot nga ilang girekord, busa kuhaon pag-usab sa facilitator ang imong nawong sa sunod nimong bisita.')}</Notice> : null}
        {(!consent || ownConsentNeeded) && biometrics ? (
          <Button variant="outline" loading={biometricsSaving} onPress={() => void giveConsent({
            consentVersion: biometrics.policy.version, retentionUntil: biometrics.policy.retentionUntil, expectedConsentId: biometrics.consent?.id ?? null,
          }).then((saved) => { if (saved) { setOwnConsentNeeded(false); setError(''); } }).catch((cause) => setError(errorText(cause, t)))}>{t('I agree', 'Mouyon ko')}</Button>
        ) : null}
      </Card>

      {/* 3. Selfie */}
      <Card style={{ gap: 12 }}>
        <View style={s.stepRow}>
          <ScanFace size={20} color={c.primary} />
          <Txt variant="label" style={{ flex: 1 }}>{t('3. Take a selfie', '3. Kuhai og selfie')}</Txt>
        </View>
        <Txt variant="small">{t('Face the camera in good light, without a mask, cap or sunglasses.', 'Atubangi ang camera sa hayag nga lugar, walay mask, kalo o sunglasses.')}</Txt>
        <Button icon={Camera} disabled={!selectedId || !consent || ownConsentNeeded} onPress={() => { setError(''); setSelfieOpen(true); }}>
          {t('Take selfie and send', 'Kuhai og selfie ug ipadala')}
        </Button>
      </Card>
      {error ? <Notice tone="error">{error}</Notice> : null}
    </Page>
  );
}

export function SelfieCamera({ t, busy, error, onCancel, onPhoto, busyText }: { t: Translate; busy: boolean; error: string; onCancel: () => void; onPhoto: (uri: string) => void; busyText?: string }) {
  const [permission, requestPermission] = useCameraPermissions();
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState('');
  const camera = useRef<CameraView>(null);
  if (!permission?.granted) {
    return (
      <Page title={t('Take a selfie', 'Kuhai og selfie')} footer={
        permission && !permission.canAskAgain
          ? <Button onPress={() => void Linking.openSettings()}>{t('Open settings', 'Ablihi ang settings')}</Button>
          : <Button icon={Camera} onPress={() => void requestPermission()}>{t('Allow camera', 'Tugoti ang camera')}</Button>
      }>
        <Notice>{t('GarantiyAid uses the camera only to take this selfie.', 'Gamiton lamang sa GarantiyAid ang camera aron kuhaan kini nga selfie.')}</Notice>
        <Button variant="ghost" onPress={onCancel}>{t('Cancel', 'Kanselahon')}</Button>
      </Page>
    );
  }
  const capture = async () => {
    if (busy || !ready) return;
    setFailed('');
    try {
      const picture = await camera.current?.takePictureAsync({ quality: 0.7, exif: false, shutterSound: false });
      if (!picture) throw new Error('CAMERA_EMPTY');
      // Only the head and shoulders are kept, not the room behind.
      const selfie = await cropSelfie(picture.uri);
      if (!selfie) {
        setFailed(t('Your face was not found. Face the camera in good light and try again.', 'Wala makit-i ang imong nawong. Atubangi ang camera sa hayag nga lugar ug sulayi pag-usab.'));
        return;
      }
      onPhoto(selfie);
    } catch {
      setFailed(t('The photo could not be taken. Try again.', 'Wala makuha ang litrato. Sulayi pag-usab.'));
    }
  };
  return (
    <View style={s.cameraScreen}>
      <CameraView ref={camera} style={StyleSheet.absoluteFill} facing="front" onCameraReady={() => setReady(true)}
        onMountError={() => setFailed(t('The camera could not start.', 'Wala nagsugod ang camera.'))} />
      <View style={s.cameraBottom}>
        <Txt variant="label" style={{ color: c.onPrimary, textAlign: 'center' }}>{t('Center your face, then tap the button', 'Isentro ang imong nawong, unya i-tap ang button')}</Txt>
        {busy ? <Txt variant="small" style={{ color: '#C9D8F2', textAlign: 'center' }}>{busyText ?? t('Comparing with your ID… this can take a minute.', 'Gikumpara sa imong ID… mahimong molungtad og usa ka minuto.')}</Txt> : null}
        {failed || error ? <Notice tone="error">{failed || error}</Notice> : null}
        <Pressable accessibilityRole="button" accessibilityLabel={t('Take selfie', 'Kuhai og selfie')} accessibilityState={{ disabled: !ready || busy, busy }}
          disabled={!ready || busy} onPress={() => void capture()} style={[s.shutter, (!ready || busy) && { opacity: 0.6 }]}>
          {busy || !ready ? <ActivityIndicator color={c.primary} /> : <View style={s.shutterInner} />}
        </Pressable>
        <Button variant="white" disabled={busy} onPress={onCancel}>{t('Cancel', 'Kanselahon')}</Button>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: c.outline },
  optionOn: { borderColor: c.primary, backgroundColor: c.primarySoft },
  cameraScreen: { flex: 1, backgroundColor: '#000' },
  cameraBottom: { position: 'absolute', left: 0, right: 0, bottom: 0, gap: 10, padding: 20, paddingBottom: 36 },
  shutter: { alignSelf: 'center', width: 76, height: 76, borderRadius: 38, borderWidth: 4, borderColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  shutterInner: { width: 58, height: 58, borderRadius: 29, backgroundColor: '#FFFFFF' },
});
