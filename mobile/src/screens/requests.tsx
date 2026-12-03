import React, { useEffect, useRef, useState } from 'react';
import { Image, Platform, Pressable, StyleSheet, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import * as DocumentPicker from 'expo-document-picker';
import {
  BookOpen, Camera, Check, CircleAlert, Download, FileText, FolderOpen, HeartHandshake, IdCard, Plus, RefreshCw, RotateCcw, ScanFace, Send, Trash2, UserRound,
  type LucideIcon,
} from 'lucide-react-native';
import {
  Badge, Button, Card, Chip, ConfirmationModal, EmptyState, Field, LoadingSkeleton, Notice, Page, ScreenIntro, SectionHeader, StepProgress, TextLink, Txt, flow, usePullRefresh,
} from '../components';
import { BirthDatePicker } from '../birth-date-picker';
import { BarangayPicker } from '../barangay-picker';
import {
  ApiRequestError, IS_SHARED_BACKEND, MAX_DOCUMENT_BYTES, downloadBurialLetter, getBarangays, getBurialReferrals, getCurrentBeneficiary, getIntakes, getOpenPrograms,
  hasServerFeature, type Barangay,
  intakeProgram, isLinked, newRequestId, offersRegistrationFaceSetup, submitIntake, type BurialReferral, type Intake, type IntakeDocument, type OpenProgram, type ProgramRequirement,
} from '../api';
import { burialReferralStep } from '../burial-referral';
import { displayMobile, registrationContact } from '../contact';
import { documentsNeeded, openProfileChange, PROFILE_FIELDS, profileChangeGroup, profileChangeOf, profileChangeProblems, profileChanges, profileValues, type ProfileChanges, type ProfileValues } from '../profile-change';
import { burialGroup, burialPrefill, canRequestBurialAgain, programGroup, REQUEST_GROUPS, requestDate, type BurialPrefill, type RequestGroup } from '../my-requests';
import { prepareDocumentFile } from '../document-file';
import { enrollmentStatus } from './program-apply';
import { clearDraft, listSavedFiles, loadDraft, rememberSentFiles, saveDraft, saveFile, sentFiles, type SavedFile } from '../intake-files';
import { SelfieCamera } from './identity';
import { isOfficeRecoveryNote, isRegistrationRecovery, RegistrationRecovery } from '../registration-recovery';
import { useAccountStatus, useDemo } from '../state';
import { registrationGuide } from '../status-guide';
import { StatusCard } from '../status-card';
import { colors as c } from '../theme';
import type { Translate } from '../format';
import { friendlyError } from '../errors';


// ───────────── Labels shared by the list and the forms ─────────────

/** Waiting for review / Correction requested / Approved, with the badge tone; a registration reads as its link status. */
export function intakeStatus(status: Intake['status'], t: Translate, kind: Intake['kind'] = 'BURIAL') {
  const registration = kind === 'REGISTRATION';
  if (kind === 'PROFILE_CHANGE') {
    if (status === 'COMPLETED') return { label: t('Approved · record updated', 'Naaprobahan · na-update ang rekord'), tone: 'success' as const };
    if (status === 'REJECTED') return { label: t('Not approved', 'Wala naaprobahi'), tone: 'neutral' as const };
    if (status === 'CORRECTION') return { label: t('Correction requested', 'Gipangayo ang pagtul-id'), tone: 'error' as const };
    return { label: t('Waiting for staff review', 'Naghulat sa pagsusi sa staff'), tone: 'warning' as const };
  }
  if (status === 'CORRECTION') return { label: t('Correction requested', 'Gipangayo ang pagtul-id'), tone: 'error' as const };
  // A completed burial request was accepted and filed as a referral; only the receiving office's answer approves it.
  if (status === 'COMPLETED') return registration ? { label: t('Account linked', 'Na-link na ang account'), tone: 'success' as const }
    : { label: t('Accepted by barangay', 'Gidawat sa barangay'), tone: 'info' as const };
  return registration ? { label: t('Waiting for barangay review', 'Naghulat sa pagsusi sa barangay'), tone: 'warning' as const }
    : { label: t('Waiting for review', 'Naghulat sa pagsusi'), tone: 'warning' as const };
}

const fieldLabels: Record<string, [string, string]> = {
  firstName: ['First name', 'Unang ngalan'], middleName: ['Middle name', 'Tunga nga ngalan'], lastName: ['Last name', 'Apelyido'],
  birthDate: ['Birth date', 'Petsa sa pagkatawo'], sex: ['Sex', 'Sekso'], address: ['Address', 'Adres'], sitioPurok: ['Sitio / Purok', 'Sitio / Purok'],
  barangayId: ['Barangay', 'Barangay'], contactNumber: ['Mobile number', 'Mobile number'], email: ['Email', 'Email'], philsysNumber: ['PhilSys number', 'PhilSys number'],
  deceasedName: ["Deceased person's name", 'Ngalan sa namatay'], deathDate: ['Date of death', 'Petsa sa kamatayon'],
  relationship: ['Your relationship', 'Imong relasyon'], purpose: ['Purpose of the request', 'Katuyoan sa request'], selfie: ['Live selfie', 'Live selfie'],
};

const documentTypes: { value: string; en: string; bs: string; photoId?: boolean }[] = [
  { value: 'VALID_ID', en: 'Valid ID', bs: 'Valid ID', photoId: true },
  { value: 'SENIOR_CITIZEN_ID', en: 'Senior citizen ID', bs: 'Senior citizen ID', photoId: true },
  { value: 'PWD_ID', en: 'PWD ID', bs: 'PWD ID', photoId: true },
  { value: 'BIRTH_CERTIFICATE', en: 'Birth certificate', bs: 'Birth certificate' },
  { value: 'BARANGAY_CERTIFICATE', en: 'Barangay certificate', bs: 'Barangay certificate' },
  { value: 'PROOF_OF_RESIDENCY', en: 'Proof of residency', bs: 'Pamatuod sa pagpuyo' },
  { value: 'MEDICAL_CERTIFICATE', en: 'Medical certificate', bs: 'Medical certificate' },
  { value: 'OTHER', en: 'Other document', bs: 'Laing dokumento' },
];
const typeLabel = (value: string, t: Translate) => { const type = documentTypes.find((item) => item.value === value); return type ? t(type.en, type.bs) : value; };

/** What staff pointed at: a detail field, a file of the request, or the selfie. */
export function correctionTargetLabel(intake: Pick<Intake, 'files'>, target: string, t: Translate) {
  const label = fieldLabels[target];
  if (label) return t(label[0], label[1]);
  const file = intake.files.find((item) => item.fileId === target);
  if (file) return `${file.documentName || typeLabel(file.documentType, t)} (${file.originalFileName})`;
  return target;
}

function errorText(cause: unknown, t: Translate) {
  if (!(cause instanceof ApiRequestError)) return t('Something went wrong. Try again.', 'Naay sayop. Sulayi pag-usab.');
  if (cause.code === 'NETWORK_ERROR') return t('The upload stopped. Check your connection and tap Retry.', 'Nahunong ang upload. Susiha ang koneksyon ug i-tap ang Sulayi pag-usab.');
  if (cause.code === 'MOBILE_INTAKE_CHANGED') return t('This request changed at the office. Open My requests to see its latest status.', 'Nausab kini nga request sa opisina. Ablihi ang Akong mga request aron makita ang bag-ong status.');
  if (cause.code.startsWith('PROGRAM_')) return t('The program you chose stopped accepting applications. Choose another one or none.', 'Ang programa nga imong gipili wala na modawat og aplikasyon. Pagpili og lain o wala.');
  if (cause.code === 'ID_IMAGE_REQUIRED') return t('Mark a photo of your ID (JPEG or PNG) as your photo ID.', 'Markahi ang litrato sa imong ID (JPEG o PNG) isip imong photo ID.');
  if (cause.status === 413) return t('A file is too large. Use files up to 5 MB.', 'Dako kaayo ang usa ka file. Gamita ang file nga hangtod 5 MB.');
  return friendlyError(cause, t);
}

// ───────────── Documents: existing uploads on this phone, or new files and photos ─────────────

export type DocItem = {
  key: string; savedId: string; name: string; mimeType: string; uri: string; size: number;
  documentType: string; documentName: string;
  /** The file this item stood for in the returned request, and whether staff asked to replace it. */
  previousFileId?: string; flagged?: boolean; replaced?: boolean;
};
const fromSaved = (file: SavedFile, documentType: string, documentName = ''): DocItem => ({
  key: newRequestId(), savedId: file.id, name: file.name, mimeType: file.mimeType, uri: file.uri, size: file.size, documentType, documentName,
});
const isImage = (item: { mimeType: string }) => item.mimeType === 'image/jpeg' || item.mimeType === 'image/png';

function DocumentsEditor({ items, onChange, t, photoIdKey, onPhotoId, suggestions, cameraPhoto }: {
  items: DocItem[]; onChange: (items: DocItem[]) => void; t: Translate;
  /** Registration only: which item is the photo ID compared with the selfie. */
  photoIdKey?: string; onPhotoId?: (key: string) => void;
  suggestions: { documentType: string; documentName?: string }[];
  /** A photo just taken with the ID camera, offered as a new file. */
  cameraPhoto?: { uri: string; name: string; mimeType: string; size?: number } | null;
}) {
  const [saved, setSaved] = useState<SavedFile[]>([]);
  const [showSaved, setShowSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [nextType, setNextType] = useState(suggestions[0]?.documentType ?? 'VALID_ID');
  const [nextName, setNextName] = useState(suggestions[0]?.documentName ?? '');
  // Only photos taken after this list opened are new; an earlier one (such as the sign-up ID photo) is not re-added.
  const usedPhoto = useRef(cameraPhoto?.uri ?? '');
  useEffect(() => { void listSavedFiles().then(setSaved); }, [items.length]);
  // A photo taken with the camera is added once, as the type chosen before opening the camera.
  useEffect(() => {
    if (!cameraPhoto || usedPhoto.current === cameraPhoto.uri) return;
    usedPhoto.current = cameraPhoto.uri;
    void add({ uri: cameraPhoto.uri, name: cameraPhoto.name, mimeType: cameraPhoto.mimeType, size: cameraPhoto.size });
  }, [cameraPhoto?.uri]);

  const add = async (source: { uri: string; name: string; mimeType: string; size?: number | null }, replacing?: DocItem) => {
    if (!replacing && items.length >= 6) { setError(t('A request can have up to 6 files.', 'Hangtod 6 ka file lang matag request.')); return; }
    if ((source.size ?? 0) > MAX_DOCUMENT_BYTES) { setError(t('Choose a file up to 5 MB.', 'Pagpili og file nga hangtod 5 MB.')); return; }
    setBusy(true);
    setError('');
    try {
      const file = await saveFile(source);
      if (replacing) onChange(items.map((item) => item.key === replacing.key ? { ...fromSaved(file, item.documentType, item.documentName), key: item.key, previousFileId: item.previousFileId, flagged: item.flagged, replaced: true } : item));
      else {
        const item = fromSaved(file, nextType, nextType === 'OTHER' ? nextName.trim() : '');
        onChange([...items, item]);
        if (onPhotoId && !photoIdKey && documentTypes.find((type) => type.value === nextType)?.photoId && isImage(item)) onPhotoId(item.key);
      }
    } catch {
      setError(t('The file could not be read. Choose it again.', 'Wala mabasa ang file. Pilia kini pag-usab.'));
    } finally { setBusy(false); }
  };
  const pick = async (replacing?: DocItem) => {
    const result = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/jpeg', 'image/png'], copyToCacheDirectory: true, multiple: false });
    if (result.canceled || !result.assets[0]) return;
    const asset = result.assets[0];
    const mimeType = asset.mimeType ?? (/\.png$/i.test(asset.name) ? 'image/png' : /\.pdf$/i.test(asset.name) ? 'application/pdf' : 'image/jpeg');
    if (!['application/pdf', 'image/jpeg', 'image/png'].includes(mimeType)) { setError(t('Choose a PDF, JPEG or PNG file.', 'Pagpili og PDF, JPEG o PNG nga file.')); return; }
    await add({ uri: asset.uri, name: asset.name, mimeType, size: asset.size }, replacing);
  };
  const needsName = nextType === 'OTHER' && !nextName.trim();
  const unused = saved.filter((file) => !items.some((item) => item.savedId === file.id));

  return (
    <View style={{ gap: 12 }}>
      {items.map((item) => (
        <Card key={item.key} style={{ gap: 10, ...(item.flagged && !item.replaced ? s.flagged : {}) }}>
          <View style={s.row}>
            {isImage(item) ? <Image source={{ uri: item.uri }} style={s.thumb} /> : <FileText size={28} color={c.primary} />}
            <View style={{ flex: 1, gap: 2 }}>
              <Txt variant="label" numberOfLines={1}>{item.documentName || typeLabel(item.documentType, t)}</Txt>
              <Txt variant="small" numberOfLines={1}>{item.name}</Txt>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel={t('Remove file', 'Tangtanga ang file')} onPress={() => onChange(items.filter((other) => other.key !== item.key))} hitSlop={10}>
              <Trash2 size={20} color={c.muted} />
            </Pressable>
          </View>
          {item.flagged && !item.replaced ? (
            <Notice tone="error">{t('Staff asked you to replace this file.', 'Gihangyo sa staff nga ilisan kini nga file.')}</Notice>
          ) : null}
          {item.flagged ? <Button variant="outline" icon={RefreshCw} disabled={busy} onPress={() => void pick(item)}>{t('Replace file', 'Ilisi ang file')}</Button> : null}
          {onPhotoId && documentTypes.find((type) => type.value === item.documentType)?.photoId && isImage(item) ? (
            <Chip label={photoIdKey === item.key ? t('Photo ID for the selfie ✓', 'Photo ID para sa selfie ✓') : t('Use as photo ID for the selfie', 'Gamita isip photo ID para sa selfie')}
              selected={photoIdKey === item.key} onPress={() => onPhotoId(item.key)} />
          ) : null}
        </Card>
      ))}

      <Card style={{ gap: 10 }}>
        <Txt variant="label">{t('Add a document', 'Pagdugang og dokumento')}</Txt>
        <View style={s.chips}>
          {suggestions.map((suggestion) => {
            const label = suggestion.documentName || typeLabel(suggestion.documentType, t);
            const selected = nextType === suggestion.documentType && (suggestion.documentName ?? '') === (nextType === 'OTHER' ? nextName : '');
            return <Chip key={label} label={label} selected={selected} onPress={() => { setNextType(suggestion.documentType); setNextName(suggestion.documentName ?? ''); }} />;
          })}
          <Chip label={t('Other…', 'Uban pa…')} selected={nextType === 'OTHER' && !suggestions.some((item) => item.documentName === nextName)} onPress={() => { setNextType('OTHER'); setNextName(''); }} />
        </View>
        {nextType === 'OTHER' ? <Field label={t('Document name', 'Ngalan sa dokumento')} value={nextName} onChangeText={setNextName} maxLength={150} /> : null}
        <Button icon={FolderOpen} variant="outline" disabled={busy || needsName} loading={busy} onPress={() => void pick()}>{t('Choose a file', 'Pagpili og file')}</Button>
        <Button icon={Camera} variant="outline" disabled={busy || needsName} onPress={() => flow('id-camera', documentTypes.find((type) => type.value === nextType)?.photoId ? {} : { kind: 'document' })}>{t('Take a photo', 'Kuhai og litrato')}</Button>
        {unused.length ? (
          <>
            <TextLink onPress={() => setShowSaved(!showSaved)}>{showSaved ? t('Hide files on this phone', 'Tagoa ang mga file niini nga phone') : t(`Use a file you added before (${unused.length})`, `Gamita ang file nga imong gidugang kaniadto (${unused.length})`)}</TextLink>
            {showSaved ? unused.map((file) => (
              <Pressable key={file.id} accessibilityRole="button" disabled={needsName || items.length >= 6} onPress={() => {
                const item = fromSaved(file, nextType, nextType === 'OTHER' ? nextName.trim() : '');
                onChange([...items, item]);
                if (onPhotoId && !photoIdKey && documentTypes.find((type) => type.value === nextType)?.photoId && isImage(item)) onPhotoId(item.key);
              }} style={s.savedRow}>
                {isImage(file) ? <Image source={{ uri: file.uri }} style={s.thumbSmall} /> : <FileText size={20} color={c.primary} />}
                <Txt style={{ flex: 1 }} numberOfLines={1}>{file.name}</Txt>
                <Plus size={18} color={c.primary} />
              </Pressable>
            )) : null}
          </>
        ) : null}
        {error ? <Notice tone="error">{error}</Notice> : null}
      </Card>
    </View>
  );
}

function UploadProgress({ fraction, t }: { fraction: number; t: Translate }) {
  return (
    <View style={{ gap: 6 }} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(fraction * 100) }}>
      <Txt variant="small">{fraction < 1 ? t(`Uploading… ${Math.round(fraction * 100)}%`, `Gi-upload… ${Math.round(fraction * 100)}%`) : t('Saving at the office…', 'Gitipigan sa opisina…')}</Txt>
      <View style={s.track}><View style={[s.bar, { width: `${Math.max(4, Math.round(fraction * 100))}%` }]} /></View>
    </View>
  );
}

/** Files of a returned request, restored from this phone, with the ones staff named marked for replacement. */
async function restoreFiles(intake: Intake): Promise<DocItem[]> {
  const local = await sentFiles(intake.intakeId);
  const targets = new Set(intake.correction?.targets ?? []);
  return intake.files.flatMap((file) => {
    const saved = local[file.fileId];
    if (!saved) return [];
    return [{ ...fromSaved(saved, file.documentType, file.documentName ?? ''), previousFileId: file.fileId, flagged: targets.has(file.fileId) }];
  });
}

const fieldError = (flagged: boolean, t: Translate) => flagged ? t('Staff asked you to correct this.', 'Gihangyo sa staff nga tul-iron kini.') : undefined;

// ───────────── Registration: Personal details → Program → Documents and ID → Live selfie → Review and submit ─────────────

type PersonDraft = { firstName: string; middleName: string; lastName: string; birthDate: string; sex: '' | 'FEMALE' | 'MALE' | 'UNKNOWN'; address: string; sitioPurok: string };
type RegistrationDraft = { version?: 2; step: number; details: PersonDraft; documents: DocItem[]; photoIdKey: string; consent: boolean;
  /** Optional and separate: also use the same selfie for the pickup face profile (servers with registration_face_enrollment). */
  pickupFace?: boolean;
  /** The program applied for with this registration; empty for none. */
  programId: string; programName: string };
const REGISTRATION_DRAFT = 'registration';

/** A program requirement as a document type of this form ("OTHER" with its name). */
const requirementType = (requirement: ProgramRequirement): { documentType: string; documentName?: string } => ({
  documentType: requirement.docType.toUpperCase(), ...(requirement.documentName ? { documentName: requirement.documentName } : {}) });
const covers = (items: DocItem[], requirement: ProgramRequirement) => items.some((item) => item.documentType === requirement.docType.toUpperCase()
  && (!requirement.documentName || item.documentName.trim().toLowerCase() === requirement.documentName.trim().toLowerCase()));
const requirementName = (requirement: ProgramRequirement, t: Translate) => requirement.documentName || typeLabel(requirement.docType.toUpperCase(), t);

export function RegistrationRequestScreen() {
  const { accessToken, beneficiary, registration, refreshAccount, refreshAccountStatus, t } = useDemo();
  const { recovery } = useLocalSearchParams<{ recovery?: string }>();
  const recovering = recovery === '1';
  const draftKey = recovering ? `${REGISTRATION_DRAFT}:recovery:${beneficiary?.id ?? ''}` : REGISTRATION_DRAFT;
  const account = useAccountStatus();
  const [draft, setDraft] = useState<RegistrationDraft | null>(null);
  const [intake, setIntake] = useState<Intake | null | undefined>(undefined);
  const [intakeLoadFailed, setIntakeLoadFailed] = useState(false);
  const [intakeRetry, setIntakeRetry] = useState(0);
  const [selfie, setSelfie] = useState('');
  const [camera, setCamera] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [missing, setMissing] = useState<Record<string, boolean>>({});
  const [programs, setPrograms] = useState<OpenProgram[] | null>(null);
  const [programsError, setProgramsError] = useState(false);
  const loadPrograms = async () => {
    if (!accessToken || recovering) return;
    setProgramsError(false);
    try { setPrograms(await getOpenPrograms(accessToken)); } catch { setProgramsError(true); }
  };
  useEffect(() => { void loadPrograms(); }, [accessToken, recovering]);
  usePullRefresh(loadPrograms);

  // Prefill: a returned request, else a saved draft, else the sign-up details this app already has.
  useEffect(() => {
    if (!accessToken) return;
    let active = true;
    void (async () => {
      let current: Intake | null = null;
      setIntake(undefined);
      setIntakeLoadFailed(false);
      try {
        current = (await getIntakes(accessToken)).find((item) => item.kind === 'REGISTRATION') ?? null;
      } catch {
        if (active) setIntakeLoadFailed(true);
        return;
      }
      if (!active) return;
      if (isRegistrationRecovery(current) && !recovering) {
        setIntake(current);
        return;
      }
      let saved = await loadDraft<RegistrationDraft>(draftKey);
      // Drafts saved before the Program step keep their place one step later.
      if (saved && saved.version !== 2) saved = { ...saved, version: 2, step: saved.step >= 1 ? saved.step + 1 : saved.step, programId: '', programName: '' };
      // A returned request keeps the program it was sent with.
      const sentProgram = current ? intakeProgram(current) : null;
      const chosen = sentProgram ? { programId: sentProgram.programId, programName: sentProgram.programName } : { programId: '', programName: '' };
      let next: RegistrationDraft;
      if (current?.status === 'CORRECTION' && !(saved && saved.documents.some((item) => item.previousFileId))) {
        const d = current.details;
        const documents = await restoreFiles(current);
        next = { version: 2, step: 0, consent: false, ...chosen, documents, photoIdKey: documents.find((_, index) => current!.files[index]?.isPhotoId)?.key ?? '',
          details: { firstName: d.firstName ?? '', middleName: d.middleName ?? '', lastName: d.lastName ?? '', birthDate: d.birthDate ?? '',
            sex: (d.sex as PersonDraft['sex']) ?? '', address: d.address ?? '', sitioPurok: d.sitioPurok ?? '' } };
      } else if (saved) {
        next = saved;
      } else {
        const sex = (beneficiary?.sex ?? registration.sex ?? '').toLowerCase();
        next = { version: 2, step: 0, consent: false, ...chosen, documents: [], photoIdKey: '', details: {
          firstName: beneficiary?.firstName ?? registration.firstName ?? '', middleName: beneficiary?.middleName ?? registration.middleName ?? '',
          lastName: beneficiary?.lastName ?? registration.lastName ?? '', birthDate: beneficiary?.birthDate ?? registration.birthDate ?? '',
          sex: sex === 'female' ? 'FEMALE' : sex === 'male' ? 'MALE' : sex ? 'UNKNOWN' : '', address: beneficiary?.address ?? registration.address ?? '', sitioPurok: '' } };
        // The ID photo taken at sign-up is offered as the first document.
        const photo = registration.idPhoto;
        if (photo && /\.(jpe?g|png)$/i.test(photo.name)) {
          try {
            const file = await saveFile({ uri: photo.uri, name: photo.name, mimeType: photo.mimeType ?? 'image/jpeg', size: photo.size });
            const item = fromSaved(file, 'VALID_ID');
            next = { ...next, documents: [item], photoIdKey: item.key };
          } catch { /* They can add it again. */ }
        }
      }
      if (active) { setIntake(current); setDraft(next); }
    })();
    return () => { active = false; };
  }, [accessToken, intakeRetry, recovering, draftKey]);

  // Keep what was typed, so going back or leaving the form loses nothing. The selfie is never stored.
  useEffect(() => {
    if (!draft) return;
    const timer = setTimeout(() => { void saveDraft(draftKey, draft); }, 300);
    return () => clearTimeout(timer);
  }, [draft, draftKey]);

  const title = recovering ? t('Account recovery', 'Pagbawi sa account') : t('Registration request', 'Request sa pagparehistro');
  if (!IS_SHARED_BACKEND || !accessToken || !beneficiary) return <Page title={title}><Notice persist>{t('Log in first.', 'Log in una.')}</Notice></Page>;
  const accountGuide = registrationGuide(account, t);
  if (isLinked(beneficiary) || intake?.status === 'COMPLETED') {
    return <Page title={title}>{accountGuide && account.kind === 'linked' ? <StatusCard guide={accountGuide} t={t} label={t('REGISTRATION STATUS', 'KAHIMTANG SA REHISTRO')} />
      : <ScreenIntro icon={Check} tone="green" title={t('Account linked', 'Na-link na ang account')} />}</Page>;
  }
  if (!recovering && (isRegistrationRecovery(intake) || (intake === null && beneficiary.linkStatus === 'REJECTED' && isOfficeRecoveryNote(beneficiary.linkNote)))) {
    return <Page title={t('Account recovery', 'Pagbawi sa account')}><RegistrationRecovery t={t} canSendEvidence={beneficiary.phoneVerified} /></Page>;
  }
  if (intakeLoadFailed) {
    return <Page title={title}>
      <Notice tone="error">{t('Could not check your registration. Check your connection and try again.', 'Wala masusi ang imong rehistro. Susiha ang koneksyon ug sulayi pag-usab.')}</Notice>
      <Button onPress={() => setIntakeRetry((attempt) => attempt + 1)}>{t('Try again', 'Sulayi pag-usab')}</Button>
    </Page>;
  }
  if (!draft || intake === undefined) return <Page title={title}><LoadingSkeleton label={t('Loading your details…', 'Gi-load ang imong detalye…')} lines={4} /></Page>;
  if (intake?.status === 'SUBMITTED') {
    return <Page title={title}>{accountGuide && account.kind === 'pending'
      ? <StatusCard guide={accountGuide} t={t} label={t('REGISTRATION STATUS', 'KAHIMTANG SA REHISTRO')} onRefresh={() => void refreshAccountStatus()} />
      : <ScreenIntro icon={Send} tone="amber" title={t('Waiting for barangay review', 'Naghulat sa pagsusi sa barangay')} />}
      <Button variant="outline" onPress={() => router.replace('/requests')}>{t('Open My requests', 'Ablihi ang Akong mga request')}</Button></Page>;
  }

  const targets = new Set(intake?.correction?.targets ?? []);
  const set = (value: Partial<RegistrationDraft>) => setDraft((previous) => previous && { ...previous, ...value });
  const setDetail = (key: keyof PersonDraft, value: string) => { setDraft((previous) => previous && { ...previous, details: { ...previous.details, [key]: value } }); setMissing((m) => ({ ...m, [key]: false })); };
  const d = draft.details;
  const photoId = draft.documents.find((item) => item.key === draft.photoIdKey);
  const unreplaced = draft.documents.filter((item) => item.flagged && !item.replaced);
  const lostFiles = (intake?.files.length ?? 0) > 0 && draft.documents.filter((item) => item.previousFileId).length < (intake?.files.length ?? 0);

  const validDetails = () => {
    const next = { firstName: !d.firstName.trim(), lastName: !d.lastName.trim(), birthDate: !/^\d{4}-\d{2}-\d{2}$/.test(d.birthDate), sex: !d.sex, address: d.address.trim().length < 5 };
    setMissing(next);
    return !Object.values(next).some(Boolean);
  };
  const canLeaveDocuments = draft.documents.length > 0 && !!photoId && unreplaced.length === 0;
  const offersFaceSetup = !recovering && offersRegistrationFaceSetup();
  const steps = [t('Personal details', 'Personal nga detalye'), t('Program', 'Programa'), t('Documents and ID', 'Mga dokumento ug ID'), t('Live selfie', 'Live selfie'), t('Review and submit', 'Susiha ug ipadala')];
  // The chosen program, while it accepts applications, and what it requires.
  const program = recovering ? null : programs?.find((item) => item.id === draft.programId) ?? null;
  const programGone = !!draft.programId && !!programs && !program;
  const requirements = program?.requirements ?? [];
  const defaultSuggestions: { documentType: string; documentName?: string }[] = [{ documentType: 'VALID_ID' }, { documentType: 'BARANGAY_CERTIFICATE' }, { documentType: 'PROOF_OF_RESIDENCY' }, { documentType: 'SENIOR_CITIZEN_ID' }, { documentType: 'PWD_ID' }];
  const suggestions: { documentType: string; documentName?: string }[] = [...requirements.map(requirementType), ...defaultSuggestions]
    .filter((item, index, all) => all.findIndex((other) => other.documentType === item.documentType && other.documentName === item.documentName) === index);

  const submit = async () => {
    if (!photoId || !selfie) return;
    setError('');
    setProgress(0);
    try {
      const documents: IntakeDocument[] = draft.documents.map((item) => ({ documentType: item.documentType, documentName: item.documentType === 'OTHER' ? item.documentName : null,
        file: { uri: item.uri, name: item.name, type: item.mimeType } }));
      const sent = await submitIntake(accessToken, {
        kind: 'REGISTRATION', ...(intake?.status === 'CORRECTION' ? { revision: intake.revision } : {}),
        details: { firstName: d.firstName.trim(), middleName: d.middleName.trim() || null, lastName: d.lastName.trim(), birthDate: d.birthDate,
          sex: d.sex || 'UNKNOWN', address: d.address.trim(), sitioPurok: d.sitioPurok.trim() || null, barangayId: beneficiary.barangayId,
          // The number this account verified by SMS, so staff do not type it again.
          ...registrationContact(beneficiary) },
        documents, photoIdIndex: draft.documents.indexOf(photoId), selfie: { uri: selfie, name: 'selfie.jpg', type: 'image/jpeg' },
        ...(program ? { programId: program.id } : {}),
        pickupFaceConsent: offersFaceSetup && !!draft.pickupFace,
      }, setProgress);
      await rememberSentFiles(sent.intakeId, sent.files.map((file, index) => ({ fileId: file.fileId, savedId: draft.documents[index].savedId })));
      await clearDraft(draftKey);
      try { await refreshAccount(await getCurrentBeneficiary(accessToken)); } catch { /* My requests shows the result. */ }
      router.replace('/requests');
    } catch (cause) {
      setError(errorText(cause, t));
      setProgress(null);
    }
  };

  if (camera) {
    return <SelfieCamera t={t} busy={false} error="" onCancel={() => setCamera(false)} onPhoto={(uri) => { setSelfie(uri); setCamera(false); }} />;
  }

  const footer = (
    <View style={{ gap: 8 }}>
      {draft.step === 0 ? <Button onPress={() => { if (validDetails()) set({ step: recovering ? 2 : 1 }); }}>{t('Continue', 'Padayon')}</Button> : null}
      {draft.step === 1 ? <Button disabled={programGone || (!programs && !programsError)} onPress={() => set({ step: 2 })}>{t('Continue', 'Padayon')}</Button> : null}
      {draft.step === 2 ? <Button disabled={!canLeaveDocuments} onPress={() => set({ step: 3 })}>{t('Continue', 'Padayon')}</Button> : null}
      {draft.step === 3 ? <Button disabled={!selfie || !draft.consent} onPress={() => set({ step: 4 })}>{t('Continue', 'Padayon')}</Button> : null}
      {draft.step === 4 ? (
        progress !== null ? <UploadProgress fraction={progress} t={t} />
          : <Button icon={error ? RefreshCw : Send} onPress={() => void submit()}>{error ? t('Retry', 'Sulayi pag-usab') : intake?.status === 'CORRECTION' ? t('Resubmit request', 'Ipadala pag-usab ang request') : t('Submit request', 'Ipadala ang request')}</Button>
      ) : null}
      {draft.step > 0 && progress === null ? <Button variant="ghost" onPress={() => set({ step: recovering && draft.step === 2 ? 0 : draft.step - 1 })}>{t('Back', 'Balik')}</Button> : null}
    </View>
  );

  return (
    <Page title={title} footer={footer}>
      <StepProgress step={draft.step + 1 - (recovering && draft.step > 1 ? 1 : 0)} total={steps.length - (recovering ? 1 : 0)} label={steps[draft.step]} />
      {intake?.status === 'CORRECTION' && !isRegistrationRecovery(intake) ? (
        <Notice tone="warning">{t('Correction requested. Staff reason: ', 'Gipangayo ang pagtul-id. Rason sa staff: ')}{intake.correction?.note ?? ''}</Notice>
      ) : null}

      {draft.step === 0 ? (
        <Card style={{ gap: 12 }}>
          <Field label={t('First name', 'Unang ngalan')} value={d.firstName} onChangeText={(v) => setDetail('firstName', v)} maxLength={100}
            error={missing.firstName ? t('Enter your first name.', 'Isulod ang imong unang ngalan.') : fieldError(targets.has('firstName'), t)} />
          <Field label={t('Middle name (optional)', 'Tunga nga ngalan (opsyonal)')} value={d.middleName} onChangeText={(v) => setDetail('middleName', v)} maxLength={100} error={fieldError(targets.has('middleName'), t)} />
          <Field label={t('Last name', 'Apelyido')} value={d.lastName} onChangeText={(v) => setDetail('lastName', v)} maxLength={100}
            error={missing.lastName ? t('Enter your last name.', 'Isulod ang imong apelyido.') : fieldError(targets.has('lastName'), t)} />
          <BirthDatePicker value={d.birthDate} onChange={(v) => setDetail('birthDate', v)}
            error={missing.birthDate ? t('Choose your birth date.', 'Pilia ang imong petsa sa pagkatawo.') : fieldError(targets.has('birthDate'), t)} />
          <View style={{ gap: 6 }}>
            <Txt variant="label">{t('Sex', 'Sekso')}</Txt>
            <View style={s.chips}>
              {([['FEMALE', t('Female', 'Babaye')], ['MALE', t('Male', 'Lalaki')], ['UNKNOWN', t('Prefer not to say', 'Dili gusto isulti')]] as const).map(([value, label]) => (
                <Chip key={value} label={label} selected={d.sex === value} onPress={() => setDetail('sex', value)} />
              ))}
            </View>
            {missing.sex || targets.has('sex') ? <Txt variant="small" style={{ color: c.error }}>{missing.sex ? t('Choose one.', 'Pagpili og usa.') : fieldError(true, t)}</Txt> : null}
          </View>
          <Field label={t('House no., street', 'Numero sa balay, dalan')} value={d.address} onChangeText={(v) => setDetail('address', v)} maxLength={500}
            error={missing.address ? t('Enter your complete address.', 'Isulod ang kompleto nimong adres.') : fieldError(targets.has('address'), t)} />
          <ContactDetails t={t} account={beneficiary} />
          <Field label={t('Sitio / Purok (optional)', 'Sitio / Purok (opsyonal)')} value={d.sitioPurok} onChangeText={(v) => setDetail('sitioPurok', v)} maxLength={120} error={fieldError(targets.has('sitioPurok'), t)} />
        </Card>
      ) : null}

      {draft.step === 1 ? (
        <>
          <Txt variant="small">{t(
            'Choose the assistance program you are applying for. When the office links your account and every required document is on your record, your application goes to staff for review.',
            'Pilia ang programa sa ayuda nga imong gi-apply-an. Inig link sa opisina sa imong account ug kompleto ang gikinahanglang dokumento, mosulod ang imong aplikasyon sa staff para sa pagsusi.')}</Txt>
          {programsError ? <><Notice tone="error">{t('Programs could not be loaded. You can continue without one and apply later from Documents.', 'Wala ma-load ang mga programa. Makapadayon ka bisan wala, ug mag-apply unya gikan sa Documents.')}</Notice>
            <Button variant="outline" onPress={() => void loadPrograms()}>{t('Try again', 'Sulayi pag-usab')}</Button></> : null}
          {!programs && !programsError ? <LoadingSkeleton label={t('Loading programs…', 'Gi-load ang mga programa…')} lines={3} /> : null}
          {programGone ? <Notice tone="warning">{t(`${draft.programName} is no longer accepting applications. Choose another program or none.`, `Ang ${draft.programName} wala na modawat og aplikasyon. Pagpili og laing programa o wala.`)}</Notice> : null}
          {programs ? (
            <View accessibilityRole="radiogroup" style={{ gap: 10 }}>
              {[null, ...programs].map((option) => {
                const selected = option ? draft.programId === option.id : !draft.programId || programGone;
                return (
                  <Pressable key={option?.id ?? 'none'} accessibilityRole="radio" accessibilityState={{ checked: selected }}
                    onPress={() => set({ programId: option?.id ?? '', programName: option?.name ?? '' })}>
                    <Card style={{ gap: 6, ...(selected ? s.chosen : {}) }}>
                      <View style={s.row}>
                        <View style={[s.radio, selected && s.radioOn]}>{selected ? <Check size={14} color={c.onPrimary} /> : null}</View>
                        <Txt variant="label" style={{ flex: 1 }}>{option ? option.name : t('No program yet', 'Wala pay programa')}</Txt>
                      </View>
                      <Txt variant="small">{!option ? t('Register only. You can apply later from Documents.', 'Rehistro lang. Makaapply ka unya gikan sa Documents.')
                        : option.requirements.length ? `${t('Needs', 'Kinahanglan')}: ${option.requirements.map((item) => requirementName(item, t)).join(', ')}`
                          : t('No documents required.', 'Walay gikinahanglang dokumento.')}</Txt>
                    </Card>
                  </Pressable>
                );
              })}
              {programs.length === 0 ? <Notice>{t('No program is accepting applications right now. You can apply later from Documents.', 'Walay programa nga nagdawat og aplikasyon karon. Makaapply ka unya gikan sa Documents.')}</Notice> : null}
            </View>
          ) : null}
        </>
      ) : null}

      {draft.step === 2 ? (
        <>
          {program && requirements.length ? (
            <Card style={{ gap: 8 }}>
              <View style={s.row}><BookOpen size={18} color={c.primary} /><Txt variant="label" style={{ flex: 1 }}>{t(`Required for ${program.name}`, `Gikinahanglan sa ${program.name}`)}</Txt></View>
              {requirements.map((requirement) => {
                const have = covers(draft.documents, requirement);
                return <View key={`${requirement.docType}:${requirement.documentName ?? ''}`} style={s.row}>
                  {have ? <Check size={16} color={c.green} /> : <CircleAlert size={16} color={c.muted} />}
                  <Txt variant="small" style={{ flex: 1 }}>{requirementName(requirement, t)}</Txt>
                </View>;
              })}
              {requirements.some((requirement) => !covers(draft.documents, requirement))
                ? <Txt variant="small">{t('You can also send missing documents from the app after the office links your account.', 'Makapadala ka pud sa kulang nga dokumento gikan sa app human i-link sa opisina ang imong account.')}</Txt> : null}
            </Card>
          ) : null}
          <Txt variant="small">{t('Add your photo ID and any documents your barangay asked for. Mark the photo of your ID that shows your face.', 'Idugang ang imong photo ID ug ang mga dokumento nga gipangayo sa barangay. Markahi ang litrato sa ID nga makita ang imong nawong.')}</Txt>
          {lostFiles ? <Notice tone="warning">{t('Some files from your first submission are not on this phone. Add them again before resubmitting.', 'Ang ubang file sa una nimong pagpadala wala niini nga phone. Idugang kini pag-usab sa dili pa ipadala.')}</Notice> : null}
          <DocumentsEditor t={t} items={draft.documents} onChange={(documents) => set({ documents, photoIdKey: documents.some((item) => item.key === draft.photoIdKey) ? draft.photoIdKey : '' })}
            photoIdKey={draft.photoIdKey} onPhotoId={(key) => set({ photoIdKey: key })} cameraPhoto={registration.idPhoto}
            suggestions={suggestions} />
          {!photoId ? <Notice>{t('Mark one JPEG or PNG photo of your ID as the photo ID.', 'Markahi ang usa ka JPEG o PNG nga litrato sa ID isip photo ID.')}</Notice> : null}
          {unreplaced.length ? <Notice tone="error">{t('Replace the files marked by staff to continue.', 'Ilisi ang mga file nga gimarkahan sa staff aron makapadayon.')}</Notice> : null}
        </>
      ) : null}

      {draft.step === 3 ? (
        <>
          {targets.has('selfie') ? <Notice tone="error">{t('Staff asked you to take a new selfie.', 'Gihangyo sa staff nga mokuha ka og bag-ong selfie.')}</Notice> : null}
          <Card style={{ gap: 10 }}>
            <Txt variant="label">{t('Your consent', 'Imong pagtugot')}</Txt>
            <Txt variant="small">{t(
              'Your live selfie is compared with the photo on your ID, or with a face already saved for your beneficiary record, to confirm it is you. It is stored encrypted. Authorized system administrators may view it privately for up to 24 hours, and it is deleted when staff finish reviewing your request.',
              'Ang imong live selfie ikumpara sa litrato sa imong ID, o sa nawong nga natipig na sa imong rekord, aron makumpirma nga ikaw kini. Gitipigan kini nga naka-encrypt. Ang mga awtorisadong administrator mahimong motan-aw niini sa pribado hangtod 24 ka oras, ug papason kini inig human sa staff pagsusi sa imong request.')}</Txt>
            <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: draft.consent }} onPress={() => set({ consent: !draft.consent })} style={s.check}>
              <View style={[s.box, draft.consent && s.boxOn]}>{draft.consent ? <Check size={16} color={c.onPrimary} /> : null}</View>
              <Txt style={{ flex: 1 }}>{t('I agree to this selfie check.', 'Mouyon ko niini nga selfie check.')}</Txt>
            </Pressable>
          </Card>
          {offersFaceSetup ? (
            <Card style={{ gap: 10 }}>
              <Txt variant="label">{t('Face setup for pickup (optional)', 'Face setup para sa pickup (opsyonal)')}</Txt>
              <Txt variant="small">{t(
                'Some pickups check your face. If you agree, this same selfie is also used to set up your pickup face after your barangay links your account and the selfie check passes. Only an encrypted face template is kept, for one year, and staff compare it with a fresh live photo at pickup. You can withdraw this later in Security & Privacy. Saying no does not affect your registration.',
                'Ang ubang pickup mosusi sa imong nawong. Kung mouyon ka, kini usab nga selfie gamiton sa pag-set up sa imong nawong para sa pickup human i-link sa barangay ang imong account ug mopasar ang selfie check. Encrypted nga face template ra ang itipig, sulod sa usa ka tuig, ug ikumpara kini sa staff sa bag-ong live nga litrato sa pickup. Mabawi nimo kini sa ulahi sa Seguridad ug Privacy. Ang pagdumili dili makaapekto sa imong rehistro.')}</Txt>
              <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: !!draft.pickupFace }} onPress={() => set({ pickupFace: !draft.pickupFace })} style={s.check}>
                <View style={[s.box, draft.pickupFace && s.boxOn]}>{draft.pickupFace ? <Check size={16} color={c.onPrimary} /> : null}</View>
                <Txt style={{ flex: 1 }}>{t('Also use this selfie for my pickup face.', 'Gamita usab kini nga selfie para sa akong nawong sa pickup.')}</Txt>
              </Pressable>
            </Card>
          ) : null}
          <Card style={{ gap: 10, alignItems: 'center' }}>
            {selfie ? <Image source={{ uri: selfie }} style={s.selfie} /> : <ScanFace size={48} color={c.primary} />}
            <Txt variant="small" style={{ textAlign: 'center' }}>{t('Face the camera in good light, without a mask, cap or sunglasses.', 'Atubangi ang camera sa hayag nga lugar, walay mask, kalo o sunglasses.')}</Txt>
            <Button icon={Camera} variant={selfie ? 'outline' : 'primary'} disabled={!draft.consent} onPress={() => setCamera(true)}>{selfie ? t('Retake selfie', 'Kuhai pag-usab') : t('Take live selfie', 'Kuhai og live selfie')}</Button>
          </Card>
        </>
      ) : null}

      {draft.step === 4 ? (
        <>
          <Card style={{ gap: 8 }}>
            <View style={s.row}><UserRound size={18} color={c.primary} /><Txt variant="label" style={{ flex: 1 }}>{t('Personal details', 'Personal nga detalye')}</Txt><TextLink onPress={() => set({ step: 0 })}>{t('Edit', 'Usba')}</TextLink></View>
            <Txt>{[d.firstName, d.middleName, d.lastName].filter(Boolean).join(' ')}</Txt>
            <Txt variant="small">{d.birthDate} · {d.sex === 'FEMALE' ? t('Female', 'Babaye') : d.sex === 'MALE' ? t('Male', 'Lalaki') : t('Prefer not to say', 'Dili gusto isulti')}</Txt>
            <Txt variant="small">{[d.address, d.sitioPurok].filter(Boolean).join(', ')}</Txt>
            <ContactDetails t={t} account={beneficiary} compact />
          </Card>
          <Card style={{ gap: 8 }}>
            <View style={s.row}><IdCard size={18} color={c.primary} /><Txt variant="label" style={{ flex: 1 }}>{t('Documents and ID', 'Mga dokumento ug ID')}</Txt><TextLink onPress={() => set({ step: 2 })}>{t('Edit', 'Usba')}</TextLink></View>
            {draft.documents.map((item) => <Txt key={item.key} variant="small">• {item.documentName || typeLabel(item.documentType, t)}{item.key === draft.photoIdKey ? t(' (photo ID)', ' (photo ID)') : ''}</Txt>)}
          </Card>
          <Card style={{ gap: 8 }}>
            <View style={s.row}><ScanFace size={18} color={c.primary} /><Txt variant="label" style={{ flex: 1 }}>{t('Live selfie', 'Live selfie')}</Txt><TextLink onPress={() => set({ step: 3 })}>{t('Retake', 'Kuhai pag-usab')}</TextLink></View>
            <Txt variant="small">{t('Captured with your consent.', 'Gikuha uban sa imong pagtugot.')}</Txt>
            {offersFaceSetup ? <Txt variant="small">{draft.pickupFace
              ? t('Also used for your pickup face once your account is linked.', 'Gamiton usab para sa imong nawong sa pickup inig ka-link sa imong account.')
              : t('Not used for pickup face. You can set it up later in Profile › Face setup for pickup.', 'Dili gamiton para sa nawong sa pickup. Mahimo nimo kini i-set up sa ulahi sa Profile › Face setup para sa pickup.')}</Txt> : null}
          </Card>
          {!recovering && <Card style={{ gap: 8 }}>
            <View style={s.row}><BookOpen size={18} color={c.primary} /><Txt variant="label" style={{ flex: 1 }}>{t('Program', 'Programa')}</Txt><TextLink onPress={() => set({ step: 1 })}>{t('Edit', 'Usba')}</TextLink></View>
            <Txt variant="small">{program ? program.name : t('No program yet', 'Wala pay programa')}</Txt>
          </Card>}
          {error ? <Notice tone="error">{error}</Notice> : null}
        </>
      ) : null}
    </Page>
  );
}

// ───────────── Burial assistance ─────────────

type BurialDraft = { intakeId: string; deceasedName: string; deathDate: string; relationship: string; purpose: string; documents: DocItem[] };
const burialDraftKey = (intakeId: string) => `burial:${intakeId}`;
const burialSuggestions = [
  { documentType: 'OTHER', documentName: 'Death certificate' },
  { documentType: 'OTHER', documentName: 'Funeral contract or bill' },
  { documentType: 'OTHER', documentName: 'Proof of relationship' },
  { documentType: 'BARANGAY_CERTIFICATE' },
  { documentType: 'VALID_ID' },
];

export function BurialRequestScreen() {
  const { accessToken, registration, t } = useDemo();
  const params = useLocalSearchParams<{ intakeId?: string } & Partial<BurialPrefill>>();
  const [draft, setDraft] = useState<BurialDraft | null>(null);
  const [intake, setIntake] = useState<Intake | null>(null);
  const [missing, setMissing] = useState<Record<string, boolean>>({});
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!accessToken) return;
    let active = true;
    void (async () => {
      const intakeId = params.intakeId || newRequestId();
      let current: Intake | null = null;
      if (params.intakeId) { try { current = (await getIntakes(accessToken)).find((item) => item.intakeId === params.intakeId) ?? null; } catch { current = null; } }
      const saved = await loadDraft<BurialDraft>(burialDraftKey(intakeId));
      let next: BurialDraft;
      if (saved) next = saved;
      else if (current) {
        const d = current.details;
        next = { intakeId, deceasedName: d.deceasedName ?? '', deathDate: d.deathDate ?? '', relationship: d.relationship ?? '', purpose: d.purpose ?? '', documents: await restoreFiles(current) };
      } else {
        // "Request again" from a finished request: the same details, editable; the documents are attached again.
        const copied = burialPrefill(params);
        next = { intakeId, ...copied, documents: [] };
      }
      if (active) { setIntake(current); setDraft(next); setReady(true); }
    })();
    return () => { active = false; };
  }, [accessToken, params.intakeId]);
  useEffect(() => {
    if (!draft) return;
    const timer = setTimeout(() => { void saveDraft(burialDraftKey(draft.intakeId), draft); }, 300);
    return () => clearTimeout(timer);
  }, [draft]);

  const title = t('Burial assistance request', 'Request sa burial assistance');
  if (!IS_SHARED_BACKEND || !accessToken) return <Page title={title}><Notice persist>{t('Log in first.', 'Log in una.')}</Notice></Page>;
  if (!ready || !draft) return <Page title={title}><LoadingSkeleton label={t('Loading…', 'Gi-load…')} lines={4} /></Page>;
  if (intake && intake.status !== 'CORRECTION') {
    return <Page title={title}><Notice persist>{intakeStatus(intake.status, t).label}</Notice><Button onPress={() => router.replace('/requests')}>{t('Open My requests', 'Ablihi ang Akong mga request')}</Button></Page>;
  }
  const targets = new Set(intake?.correction?.targets ?? []);
  const set = (value: Partial<BurialDraft>) => { setDraft((previous) => previous && { ...previous, ...value }); setMissing({}); };
  const unreplaced = draft.documents.filter((item) => item.flagged && !item.replaced);

  const submit = async () => {
    const today = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
    const next = { deceasedName: !draft.deceasedName.trim(), deathDate: !/^\d{4}-\d{2}-\d{2}$/.test(draft.deathDate) || draft.deathDate > today,
      relationship: !draft.relationship.trim(), purpose: !draft.purpose.trim(), documents: !draft.documents.length };
    setMissing(next);
    if (Object.values(next).some(Boolean) || unreplaced.length) return;
    setError('');
    setProgress(0);
    try {
      const sent = await submitIntake(accessToken, {
        kind: 'BURIAL', intakeId: draft.intakeId, ...(intake?.status === 'CORRECTION' ? { revision: intake.revision } : {}),
        details: { deceasedName: draft.deceasedName.trim(), deathDate: draft.deathDate, relationship: draft.relationship.trim(), purpose: draft.purpose.trim() },
        documents: draft.documents.map((item) => ({ documentType: item.documentType, documentName: item.documentType === 'OTHER' ? item.documentName : null, file: { uri: item.uri, name: item.name, type: item.mimeType } })),
      }, setProgress);
      await rememberSentFiles(sent.intakeId, sent.files.map((file, index) => ({ fileId: file.fileId, savedId: draft.documents[index].savedId })));
      await clearDraft(burialDraftKey(draft.intakeId));
      router.replace('/requests');
    } catch (cause) {
      setError(errorText(cause, t));
      setProgress(null);
    }
  };

  return (
    <Page title={title} footer={progress !== null ? <UploadProgress fraction={progress} t={t} />
      : <Button icon={error ? RefreshCw : Send} onPress={() => void submit()}>{error ? t('Retry', 'Sulayi pag-usab') : intake ? t('Resubmit request', 'Ipadala pag-usab ang request') : t('Submit request', 'Ipadala ang request')}</Button>}>
      {!intake && params.deceasedName ? <Notice tone="info">{t('A new request with the details of your earlier one. Check them and attach the documents again.',
        'Bag-ong request gamit ang detalye sa imong nauna. Susiha kini ug i-attach pag-usab ang mga dokumento.')}</Notice> : null}
      <ScreenIntro icon={HeartHandshake} title={title}
        subtitle={t('Request help with burial costs for a family member who has died. Your identity as the living applicant is checked with your own registration and selfie; the deceased person is not face-verified.', 'Pangayo og tabang sa gasto sa lubong sa usa ka membro sa pamilya nga namatay. Ang imong identity isip buhing aplikante susihon gamit ang imong kaugalingong rehistro ug selfie; ang namatay dili i-face-verify.')} />
      {intake?.status === 'CORRECTION' ? <Notice tone="warning">{t('Staff returned this request: ', 'Gibalik sa staff kini nga request: ')}{intake.correction?.note ?? ''}</Notice> : null}
      <Card style={{ gap: 12 }}>
        <Txt variant="label">{t('Deceased person', 'Ang namatay')}</Txt>
        <Field label={t('Full name', 'Tibuok ngalan')} value={draft.deceasedName} onChangeText={(v) => set({ deceasedName: v })} maxLength={150}
          error={missing.deceasedName ? t('Enter the full name.', 'Isulod ang tibuok ngalan.') : fieldError(targets.has('deceasedName'), t)} />
        <Field label={t('Date of death (YYYY-MM-DD)', 'Petsa sa kamatayon (YYYY-MM-DD)')} value={draft.deathDate} onChangeText={(v) => set({ deathDate: v.replace(/[^\d-]/g, '').slice(0, 10) })}
          keyboardType="numbers-and-punctuation" placeholder="2026-11-01"
          error={missing.deathDate ? t('Enter a valid date, no later than today.', 'Isulod ang husto nga petsa, dili molapas karon.') : fieldError(targets.has('deathDate'), t)} />
      </Card>
      <Card style={{ gap: 12 }}>
        <Txt variant="label">{t('You, the applicant', 'Ikaw, ang aplikante')}</Txt>
        <Field label={t('Your relationship to the deceased', 'Imong relasyon sa namatay')} value={draft.relationship} onChangeText={(v) => set({ relationship: v })} maxLength={100}
          placeholder={t('e.g. Son, Daughter, Spouse', 'pananglitan: Anak, Asawa')}
          error={missing.relationship ? t('Enter your relationship.', 'Isulod ang imong relasyon.') : fieldError(targets.has('relationship'), t)} />
        <Field label={t('Purpose of the request', 'Katuyoan sa request')} value={draft.purpose} onChangeText={(v) => set({ purpose: v })} maxLength={1500}
          error={missing.purpose ? t('Describe what the assistance is for.', 'Isulti kung para asa ang tabang.') : fieldError(targets.has('purpose'), t)} />
      </Card>
      <Txt variant="label">{t('Supporting documents', 'Mga suportang dokumento')}</Txt>
      <Txt variant="small">{t('Usually: death certificate, funeral contract or bill, and proof of your relationship.', 'Kasagaran: death certificate, kontrata o bill sa punerarya, ug pamatuod sa imong relasyon.')}</Txt>
      <DocumentsEditor t={t} items={draft.documents} onChange={(documents) => set({ documents })} suggestions={burialSuggestions} cameraPhoto={registration.idPhoto} />
      {missing.documents ? <Notice tone="error">{t('Add at least one supporting document.', 'Idugang bisan usa ka suportang dokumento.')}</Notice> : null}
      {unreplaced.length ? <Notice tone="error">{t('Replace the files marked by staff to resubmit.', 'Ilisi ang mga file nga gimarkahan sa staff aron maipadala pag-usab.')}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
    </Page>
  );
}

/** The verified mobile number (and verified email) that goes with a registration; read-only, never typed. */
function ContactDetails({ t, account, compact = false }: { t: Translate; account: { contactNumber?: string | null; email?: string | null } | null; compact?: boolean }) {
  const contact = registrationContact(account);
  if (!contact.contactNumber && !contact.email) return null;
  return <View style={{ gap: 4, ...(compact ? {} : { paddingTop: 4 }) }}>
    {!compact ? <Txt variant="label">{t('Contact details', 'Detalye sa kontak')}</Txt> : null}
    {contact.contactNumber ? <View style={s.row}>
      <Txt variant="small" style={{ flex: 1 }}>{t('Mobile number', 'Numero sa cellphone')}: {displayMobile(contact.contactNumber)}</Txt>
      <Badge tone="success">{t('Verified', 'Verified')}</Badge>
    </View> : null}
    {contact.email ? <Txt variant="small">{t('Email', 'Email')}: {contact.email}</Txt> : null}
    {!compact ? <Txt variant="caption">{t('Sent with your request so staff do not type it again. To use another number, sign in with it.',
      'Ipadala uban sa imong request aron dili na i-type sa staff. Aron mogamit og laing numero, mag-sign in gamit kini.')}</Txt> : null}
  </View>;
}

// ───────────── Profile change request (servers with profile_change_requests) ─────────────

type ProfileChangeDraft = { intakeId: string; values: ProfileValues; reason: string; documents: DocItem[] };
const profileDraftKey = (intakeId: string) => `profile-change:${intakeId}`;
const profileSuggestions = [{ documentType: 'VALID_ID' }, { documentType: 'BIRTH_CERTIFICATE' }, { documentType: 'BARANGAY_CERTIFICATE' }, { documentType: 'PROOF_OF_RESIDENCY' }];

/** Barangay names for showing a barangay change; loaded once when needed. */
function useBarangayNames(needed: boolean) {
  const [areas, setAreas] = useState<Barangay[]>([]);
  useEffect(() => {
    if (!needed) return;
    let active = true;
    getBarangays().then((items) => { if (active) setAreas(items); }).catch(() => {});
    return () => { active = false; };
  }, [needed]);
  return areas;
}

/** "Field: old → new" lines for a change request. */
export function ProfileChangeLines({ changes, current, areas, t }: { changes: ProfileChanges; current: ProfileChanges; areas: Barangay[]; t: Translate }) {
  const show = (field: string, value: string | undefined) => {
    if (!value) return '—';
    if (field === 'barangayId') return areas.find((area) => area.id === value)?.barangayName ?? t('Another barangay', 'Laing barangay');
    if (field === 'birthDate') return requestDate(value);
    return value;
  };
  return <View style={{ gap: 6 }}>
    {PROFILE_FIELDS.filter((field) => field in changes).map((field) => (
      <View key={field} style={{ gap: 2 }}>
        <Txt variant="caption">{t(...fieldLabels[field])}</Txt>
        <Txt variant="small">{show(field, current[field])} → <Txt variant="small" style={{ fontWeight: '700' }}>{show(field, changes[field])}</Txt></Txt>
      </View>
    ))}
  </View>;
}

/**
 * A linked beneficiary asks staff to change their official record. The form starts from the official values (or the
 * returned request's values), sends only the changed fields with a reason and the documents each change needs, and
 * nothing changes until staff approve it. One open request at a time; the office may also set a waiting time.
 */
export function ProfileChangeScreen() {
  const { accessToken, beneficiary, registration, t } = useDemo();
  const [draft, setDraft] = useState<ProfileChangeDraft | null>(null);
  const [open, setOpen] = useState<Intake | null>(null);
  const [areas, setAreas] = useState<Barangay[]>([]);
  const [problems, setProblems] = useState<ReturnType<typeof profileChangeProblems>>([]);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const current = profileValues(beneficiary ?? {});

  useEffect(() => {
    if (!accessToken || !beneficiary) return;
    let active = true;
    void (async () => {
      const [intakes, list] = await Promise.all([getIntakes(accessToken).catch(() => null), getBarangays().catch(() => [] as Barangay[])]);
      const existing = openProfileChange(intakes);
      const intakeId = existing?.intakeId ?? newRequestId();
      const saved = await loadDraft<ProfileChangeDraft>(profileDraftKey(intakeId));
      const requested = existing ? profileChangeOf(existing) : null;
      const next: ProfileChangeDraft = saved ?? {
        intakeId, values: { ...current, ...(requested?.changes ?? {}) }, reason: requested?.reason ?? '',
        documents: existing ? await restoreFiles(existing) : [],
      };
      if (active) { setOpen(existing); setAreas(list); setDraft(next); setReady(true); }
    })();
    return () => { active = false; };
  }, [accessToken, beneficiary?.id]);
  useEffect(() => {
    if (!draft) return;
    const timer = setTimeout(() => { void saveDraft(profileDraftKey(draft.intakeId), draft); }, 300);
    return () => clearTimeout(timer);
  }, [draft]);

  const title = t('Request a change to your record', 'Pangayo og kausaban sa imong rekord');
  if (!IS_SHARED_BACKEND || !accessToken || !beneficiary) return <Page title={title}><Notice persist>{t('Log in first.', 'Log in una.')}</Notice></Page>;
  if (!hasServerFeature('profile_change_requests')) {
    return <Page title={title}><Notice persist>{t('Your barangay office corrects your official record. Contact them or use Talk to staff.', 'Ang barangay office ang motul-id sa imong opisyal nga rekord. Kontaka sila o gamita ang Pakigsulti sa staff.')}</Notice></Page>;
  }
  if (!ready || !draft) return <Page title={title}><LoadingSkeleton label={t('Loading…', 'Gi-load…')} lines={4} /></Page>;
  if (open?.status === 'SUBMITTED') {
    return <Page title={title}>
      <ScreenIntro icon={Send} tone="amber" title={t('Waiting for staff review', 'Naghulat sa pagsusi sa staff')}
        subtitle={t('Your record changes only if staff approve this request. You get a notice when they decide.', 'Mausab ra ang imong rekord kung aprobahan sa staff kini nga request. Makadawat ka og pahibalo inig desisyon nila.')} />
      <Card><ProfileChangeLines changes={profileChangeOf(open).changes} current={profileChangeOf(open).current} areas={areas} t={t} /></Card>
      <Button variant="outline" onPress={() => router.replace('/requests')}>{t('Open My requests', 'Ablihi ang Akong mga request')}</Button>
    </Page>;
  }

  const changes = profileChanges(current, draft.values);
  const needed = documentsNeeded(changes);
  const set = (value: Partial<ProfileChangeDraft>) => { setDraft((previous) => previous && { ...previous, ...value }); setProblems([]); };
  const setValue = (field: keyof ProfileValues, value: string) => set({ values: { ...draft.values, [field]: value } });
  const has = (problem: ReturnType<typeof profileChangeProblems>[number]) => problems.includes(problem);
  const targets = new Set(open?.correction?.targets ?? []);
  const unreplaced = draft.documents.filter((item) => item.flagged && !item.replaced);

  const submit = async () => {
    const found = profileChangeProblems(changes, draft.reason, draft.documents.map((item) => item.documentType));
    setProblems(found);
    if (found.length || unreplaced.length) return;
    setError(''); setProgress(0);
    try {
      await submitIntake(accessToken, {
        kind: 'PROFILE_CHANGE', intakeId: draft.intakeId, ...(open?.status === 'CORRECTION' ? { revision: open.revision } : {}),
        details: { changes: changes as Record<string, string>, reason: draft.reason.trim() },
        documents: draft.documents.map((item) => ({ documentType: item.documentType, documentName: item.documentType === 'OTHER' ? item.documentName : null, file: { uri: item.uri, name: item.name, type: item.mimeType } })),
      }, setProgress);
      await clearDraft(profileDraftKey(draft.intakeId));
      router.replace('/requests');
    } catch (cause) {
      setProgress(null);
      if (cause instanceof ApiRequestError && cause.code === 'PROFILE_CHANGE_COOLDOWN') {
        const next = typeof cause.details?.nextAllowedAt === 'string' ? requestDate(cause.details.nextAllowedAt) : '';
        setError(next ? t(`You can request another change on ${next}.`, `Makapangayo ka og laing kausaban sa ${next}.`)
          : t('You changed your record recently. Try again later, or contact your barangay office.', 'Bag-o pa lang nausab ang imong rekord. Sulayi unya, o kontaka ang imong barangay office.'));
      } else if (cause instanceof ApiRequestError && cause.code === 'PROFILE_CHANGE_PENDING') {
        setError(t('You already have a request waiting for staff. Open My requests to see it.', 'Naa na kay request nga naghulat sa staff. Ablihi ang Akong mga request aron makita kini.'));
      } else setError(errorText(cause, t));
    }
  };

  return (
    <Page title={title} footer={progress !== null ? <UploadProgress fraction={progress} t={t} />
      : <Button icon={error ? RefreshCw : Send} onPress={() => void submit()}>{error ? t('Retry', 'Sulayi pag-usab') : open ? t('Resubmit request', 'Ipadala pag-usab ang request') : t('Send to staff for review', 'Ipadala sa staff para susihon')}</Button>}>
      <ScreenIntro icon={UserRound} title={title}
        subtitle={t('Staff check each change before your official record is updated. Change only what is wrong, and attach proof.', 'Susihon sa staff ang matag kausaban sa dili pa ma-update ang imong opisyal nga rekord. Usba lang ang sayop, ug i-attach ang pamatuod.')} />
      {open?.status === 'CORRECTION' ? <Notice tone="warning">{t('Staff returned this request: ', 'Gibalik sa staff kini nga request: ')}{open.correction?.note ?? ''}</Notice> : null}
      <Card style={{ gap: 12 }}>
        <Field label={t('First name', 'Unang ngalan')} value={draft.values.firstName} onChangeText={(v) => setValue('firstName', v)} maxLength={100} autoCapitalize="words"
          error={has('name') && !draft.values.firstName.trim() ? t('Enter your first name.', 'Isulod ang imong unang ngalan.') : fieldError(targets.has('firstName'), t)} />
        <Field label={t('Middle name (optional)', 'Tunga nga ngalan (opsyonal)')} value={draft.values.middleName} onChangeText={(v) => setValue('middleName', v)} maxLength={100} autoCapitalize="words"
          error={fieldError(targets.has('middleName'), t)} />
        <Field label={t('Last name', 'Apelyido')} value={draft.values.lastName} onChangeText={(v) => setValue('lastName', v)} maxLength={100} autoCapitalize="words"
          error={has('name') && !draft.values.lastName.trim() ? t('Enter your last name.', 'Isulod ang imong apelyido.') : fieldError(targets.has('lastName'), t)} />
        <BirthDatePicker value={draft.values.birthDate} onChange={(v) => setValue('birthDate', v)}
          error={has('birth_date') ? t('Choose your birth date.', 'Pilia ang imong petsa sa pagkatawo.') : fieldError(targets.has('birthDate'), t)} />
        <Field label={t('House no. and street', 'Numero sa balay ug dalan')} value={draft.values.address} onChangeText={(v) => setValue('address', v)} maxLength={500} autoCapitalize="words"
          error={has('address') ? t('Enter a complete address, at least 5 characters.', 'Isulod ang kompleto nga adres, labing menos 5 ka karakter.') : fieldError(targets.has('address'), t)} />
        <BarangayPicker label={t('Barangay and city', 'Barangay ug siyudad')} areas={areas} value={draft.values.barangayId} onChange={(id) => setValue('barangayId', id)} showCity
          error={fieldError(targets.has('barangayId'), t)} />
      </Card>
      {Object.keys(changes).length ? (
        <Card style={{ gap: 8 }}>
          <Txt variant="label">{t('Changes to review', 'Mga kausaban nga susihon')}</Txt>
          <ProfileChangeLines changes={changes} current={current} areas={areas} t={t} />
        </Card>
      ) : <Txt variant="small">{t('Change the details that are wrong. The others stay as they are.', 'Usba ang mga detalye nga sayop. Ang uban magpabilin.')}</Txt>}
      {has('no_change') ? <Notice tone="error">{t('Change at least one detail.', 'Usba bisan usa ka detalye.')}</Notice> : null}
      <Field label={t('Why is this change needed?', 'Nganong kinahanglan kini nga kausaban?')} value={draft.reason} onChangeText={(v) => set({ reason: v })} maxLength={500}
        placeholder={t('e.g. I moved to a new house in Tisa', 'pananglitan: Mibalhin ko og bag-ong balay sa Tisa')}
        error={has('reason') ? t('Explain the change in 10–500 characters.', 'Ipasabot ang kausaban sa 10–500 ka karakter.') : fieldError(targets.has('reason'), t)} />
      <Txt variant="label">{t('Proof', 'Pamatuod')}</Txt>
      <Txt variant="small">{needed.identity || needed.residency ? [
        needed.identity ? t('Name or birth date: a valid ID or birth certificate.', 'Ngalan o petsa sa pagkatawo: valid ID o birth certificate.') : '',
        needed.residency ? t('New barangay: a barangay certificate or proof of residency.', 'Bag-ong barangay: barangay certificate o pamatuod sa pagpuyo.') : '',
      ].filter(Boolean).join(' ') : t('An address change in the same barangay needs no document, but a proof helps staff decide faster.', 'Ang kausaban sa adres sulod sa parehas nga barangay dili kinahanglan og dokumento, apan ang pamatuod makatabang sa staff nga makadesisyon dayon.')}</Txt>
      <DocumentsEditor t={t} items={draft.documents} onChange={(documents) => set({ documents })} suggestions={profileSuggestions} cameraPhoto={registration.idPhoto} />
      {has('identity_document') ? <Notice tone="error">{t('Add a valid ID or birth certificate for a name or birth date change.', 'Idugang ang valid ID o birth certificate para sa kausaban sa ngalan o petsa sa pagkatawo.')}</Notice> : null}
      {has('residency_document') ? <Notice tone="error">{t('Add a barangay certificate or proof of residency for a barangay change.', 'Idugang ang barangay certificate o pamatuod sa pagpuyo para sa kausaban sa barangay.')}</Notice> : null}
      {unreplaced.length ? <Notice tone="error">{t('Replace the files marked by staff to resubmit.', 'Ilisi ang mga file nga gimarkahan sa staff aron maipadala pag-usab.')}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
    </Page>
  );
}

// ───────────── My requests ─────────────

/** Downloads the applicant copy of an issued referral letter and opens the phone's share sheet (save, print, send). */
function BurialLetterButton({ referral, t }: { referral: Pick<BurialReferral, 'referralId' | 'letterReference'>; t: (en: string, bs: string) => string }) {
  const { accessToken } = useDemo();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const save = async () => {
    if (!accessToken || busy) return;
    setBusy(true); setFailure('');
    try {
      const file = await prepareDocumentFile(await downloadBurialLetter(accessToken, referral));
      try { await file.save(t('Save or print the referral letter', 'I-save o i-print ang referral letter')); }
      finally { if (Platform.OS === 'web') setTimeout(file.dispose, 60_000); }
    } catch (cause) {
      setFailure(cause instanceof ApiRequestError && cause.code === 'LETTER_NOT_AVAILABLE'
        ? t('The letter is not available right now. Pull down to refresh.', 'Dili pa makuha ang sulat karon. I-drag paubos aron i-refresh.')
        : cause instanceof ApiRequestError && cause.status === 429
          ? t('Too many downloads. Try again in a few minutes.', 'Daghan kaayo nga download. Sulayi pag-usab human sa pipila ka minuto.')
          : t('The letter could not be downloaded. Check your connection and try again.', 'Wala ma-download ang sulat. Susiha ang koneksyon ug sulayi pag-usab.'));
    } finally { setBusy(false); }
  };
  return (
    <>
      <Button icon={Download} loading={busy} onPress={() => void save()}>{t('Download referral letter (PDF)', 'I-download ang referral letter (PDF)')}</Button>
      {referral.letterReference ? <View style={{ gap: 2 }}>
        <Txt variant="caption">{t('Reference no.', 'Reference no.')}</Txt>
        <Txt variant="small" selectable>{referral.letterReference}</Txt>
      </View> : null}
      {failure ? <Notice tone="error">{failure}</Notice> : null}
    </>
  );
}

export function RequestsScreen() {
  const { accessToken, beneficiary, overview, notifications, refreshAccountStatus, t } = useDemo();
  const account = useAccountStatus();
  const [intakes, setIntakes] = useState<Intake[] | null>(null);
  const [referrals, setReferrals] = useState<BurialReferral[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const load = async () => {
    if (!accessToken) return;
    setLoading(true);
    setError('');
    try {
      const [requests, filed] = await Promise.all([
        getIntakes(accessToken),
        // Referral details are extra: without a link (409) or on an older server the requests still show.
        isLinked(beneficiary) ? getBurialReferrals(accessToken).catch(() => null) : Promise.resolve([]),
      ]);
      setIntakes(requests);
      if (filed) setReferrals(filed);
    }
    catch (cause) { setError(errorText(cause, t)); }
    finally { setLoading(false); }
  };
  // Staff decide on the web app: opening this screen reads both the request and the account link again.
  useFocusEffect(React.useCallback(() => { void load(); void refreshAccountStatus(); }, [accessToken]));
  // A referral that moves (prepared, issued, closed) arrives as a notice; read the requests again when one comes in.
  const latestReferralNotice = notifications.find((notice) => notice.notificationType === 'burial_referral')?.id;
  useEffect(() => { if (latestReferralNotice) void load(); }, [latestReferralNotice]);
  usePullRefresh(() => Promise.all([load(), refreshAccountStatus()]));

  // Barangay names, only to show a barangay change in a profile update request.
  const barangayAreas = useBarangayNames(!!intakes?.some((item) => item.kind === 'PROFILE_CHANGE' && 'barangayId' in profileChangeOf(item).changes));
  const title = t('My requests', 'Akong mga request');
  if (!IS_SHARED_BACKEND || !accessToken) return <Page title={title}><Notice persist>{t('Requests are handled by your barangay office.', 'Ang barangay office ang modumala sa mga request.')}</Notice></Page>;
  const registration = intakes?.find((item) => item.kind === 'REGISTRATION');
  const chosen = registration && !isRegistrationRecovery(registration) ? intakeProgram(registration) : null;
  const recoveryWithoutIntake = !registration && beneficiary?.linkStatus === 'REJECTED' && isOfficeRecoveryNote(beneficiary.linkNote);

  // The registration's status, who decides next and the one next step; the staff reason and marked items for a correction.
  const guide = account.kind === 'recovery' ? null : registrationGuide(account, t);
  const correction = account.kind === 'correction' ? account : null;

  // Every request becomes one card in one group: needs your action, in progress, or finished.
  const barangayNames = barangayAreas;
  const cards: { key: string; group: RequestGroup; node: React.ReactNode }[] = [];
  for (const item of intakes ?? []) {
    if (account.kind === 'linked' && item.kind === 'REGISTRATION' && item.status === 'CORRECTION') continue;
    if (item.kind === 'PROFILE_CHANGE') {
      const requested = profileChangeOf(item);
      const status = intakeStatus(item.status, t, item.kind);
      cards.push({ key: item.intakeId, group: profileChangeGroup(item.status), node: (
        <Card key={item.intakeId} style={{ gap: 12, ...(item.status === 'CORRECTION' ? s.flagged : {}) }}>
          <RequestHeader icon={UserRound} title={t('Profile update', 'Pag-update sa profile')} subtitle={`${t('Sent', 'Gipadala')} ${requestDate(item.submittedAt)}`} badge={status} />
          <ProfileChangeLines changes={requested.changes} current={requested.current} areas={barangayNames} t={t} />
          {item.correction?.note ? <Notice tone={item.status === 'REJECTED' ? 'info' : 'warning'}>{t('Staff: ', 'Staff: ')}{item.correction.note}</Notice> : null}
          {item.status === 'CORRECTION' ? <Button onPress={() => router.push('/requests/profile')}>{t('Fix and resubmit', 'Tul-ira ug ipadala pag-usab')}</Button> : null}
          {item.status === 'SUBMITTED' ? <Txt variant="small">{t('Your record changes only if staff approve it. You get a notice when they decide.', 'Mausab ra ang imong rekord kung aprobahan kini sa staff. Makadawat ka og pahibalo inig desisyon nila.')}</Txt> : null}
        </Card>
      ) });
      continue;
    }
    const recovery = isRegistrationRecovery(item);
    const burial = item.kind === 'BURIAL';
    // The status card above already gives this registration's status, reason and next step.
    if (!burial && !recovery && guide) continue;
    // A filed burial request shows where its referral is: checked, prepared, issued, or the receiving office's answer.
    const filed = burial ? referrals.find((referral) => referral.referralId === (item.referral?.referralId ?? item.referralId)) : undefined;
    const referral = filed ?? item.referral ?? null;
    const step = burial && item.status === 'COMPLETED' ? burialReferralStep(referral, t) : null;
    const status = recovery ? { label: t('Account recovery', 'Pagbawi sa account'), tone: 'warning' as const }
      : step ? { label: step.label, tone: step.tone } : intakeStatus(item.status, t, item.kind);
    const group: RequestGroup = recovery || item.status === 'CORRECTION' ? 'action' : burial ? burialGroup(item.status, referral) : item.status === 'COMPLETED' ? 'done' : 'progress';
    const letter = filed?.letterAvailable ?? item.referral?.letterAvailable;
    const referralId = filed?.referralId ?? item.referral?.referralId;
    cards.push({ key: item.intakeId, group, node: (
      <Card key={item.intakeId} style={{ gap: 12, ...(item.status === 'CORRECTION' && !recovery ? s.flagged : {}) }}>
        <RequestHeader icon={burial ? HeartHandshake : UserRound} title={burial ? t('Burial assistance', 'Burial assistance') : t('Registration', 'Pagparehistro')}
          subtitle={burial ? [item.details.deceasedName, requestDate(item.submittedAt)].filter(Boolean).join(' · ') : `${t('Sent', 'Gipadala')} ${requestDate(item.submittedAt)}`}
          badge={status} />
        {recovery ? <RegistrationRecovery t={t} canSendEvidence={beneficiary?.phoneVerified} /> : item.status === 'CORRECTION' ? (
          <>
            {item.correction?.note ? <Notice tone="warning">{t('Staff: ', 'Staff: ')}{item.correction.note}</Notice> : null}
            {item.correction?.targets?.length ? (
              <View style={{ gap: 4 }}>
                <Txt variant="small">{t('Needs attention:', 'Kinahanglan atimanon:')}</Txt>
                {item.correction.targets.map((target) => (
                  <View key={target} style={s.row}><CircleAlert size={16} color={c.error} /><Txt variant="small" style={{ flex: 1, color: c.error }}>{correctionTargetLabel(item, target, t)}</Txt></View>
                ))}
              </View>
            ) : null}
            <Button onPress={() => router.push(burial ? { pathname: '/requests/burial', params: { intakeId: item.intakeId } } : '/requests/registration')}>{t('Fix and resubmit', 'Tul-ira ug ipadala pag-usab')}</Button>
          </>
        ) : null}
        {item.status === 'SUBMITTED' ? <Txt variant="small">{t('Staff will review it. You will see their decision here.', 'Susihon kini sa staff. Makita nimo dinhi ang ilang desisyon.')}</Txt> : null}
        {step ? <Txt variant="small">{step.next}</Txt> : item.status === 'COMPLETED' && !burial ? (
          <Txt variant="small">{t('Approved: your account is connected to your beneficiary record.', 'Naaprobahan: konektado na ang imong account sa imong rekord.')}</Txt>
        ) : null}
        {step && letter && referralId ? <BurialLetterButton t={t} referral={{ referralId, letterReference: filed?.letterReference ?? null }} /> : null}
        {burial && canRequestBurialAgain(referral) ? <RequestAgainButton t={t} prefill={burialPrefill(item.details)} /> : null}
      </Card>
    ) });
  }
  // Referrals the office filed without an app request (a walk-in), or whose request is no longer listed.
  for (const referral of referrals.filter((item) => !intakes?.some((intake) => (intake.referral?.referralId ?? intake.referralId) === item.referralId))) {
    const step = burialReferralStep(referral, t);
    cards.push({ key: referral.referralId, group: canRequestBurialAgain(referral) ? 'done' : 'progress', node: (
      <Card key={referral.referralId} style={{ gap: 12 }}>
        <RequestHeader icon={HeartHandshake} title={t('Burial assistance referral', 'Burial assistance referral')}
          subtitle={[referral.deceasedName, requestDate(referral.createdAt)].filter(Boolean).join(' · ')} badge={{ label: step.label, tone: step.tone }} />
        <Txt variant="small">{step.next}</Txt>
        {referral.letterAvailable ? <BurialLetterButton t={t} referral={referral} /> : null}
        {canRequestBurialAgain(referral) ? <RequestAgainButton t={t} prefill={burialPrefill(referral)} /> : null}
      </Card>
    ) });
  }
  if (chosen) {
    // The program chosen with the registration: waiting for the link, then the enrollment the office created, or what it lacked.
    const application = chosen.application;
    const enrollment = overview?.enrollments.find((item) => item.program.id === chosen.programId);
    const status = enrollment ? enrollmentStatus(enrollment.status, t)
      : application && 'enrollmentId' in application ? enrollmentStatus(application.status.toLowerCase(), t)
        : application?.status === 'MISSING_REQUIRED_DOCUMENTS' ? { label: t('Send the missing documents', 'Ipadala ang kulang nga dokumento'), tone: 'error' as const }
          : application ? { label: t('Program closed', 'Sirado na ang programa'), tone: 'neutral' as const }
            : { label: t('Waiting for your account link', 'Naghulat sa pag-link sa imong account'), tone: 'warning' as const };
    const missing = !enrollment && application?.status === 'MISSING_REQUIRED_DOCUMENTS';
    const enrollmentState = enrollment?.status ?? (application && 'enrollmentId' in application ? application.status : null);
    cards.push({ key: `program-${chosen.programId}`, group: programGroup({ missingDocuments: missing, enrollmentStatus: enrollmentState,
      closed: !!application && !missing && !('enrollmentId' in application) }), node: (
      <Card key={`program-${chosen.programId}`} style={{ gap: 12, ...(missing ? s.flagged : {}) }}>
        <RequestHeader icon={BookOpen} title={chosen.programName} subtitle={t('Program application', 'Aplikasyon sa programa')} badge={status} />
        {!application ? <Txt variant="small">{t('It goes to staff for review when the office links your account, if every required document is in your request.', 'Mosulod kini sa staff para sa pagsusi inig link sa opisina sa imong account, kung kompleto ang gikinahanglang dokumento sa imong request.')}</Txt> : null}
        {missing ? <>
          <Txt variant="small">{t('Your account is linked, but the office still needs some documents for this program.', 'Na-link na ang imong account, pero kulang pa og dokumento ang opisina para niini nga programa.')}</Txt>
          <Button onPress={() => router.push('/apply')}>{t('Send the documents and apply', 'Ipadala ang dokumento ug pag-apply')}</Button>
        </> : null}
        {enrollment?.reviewNotes ? <Txt variant="small">{enrollment.reviewNotes}</Txt> : null}
      </Card>
    ) });
  }
  const groupTitles: Record<RequestGroup, string> = {
    action: t('Needs your action', 'Kinahanglan nimong buhaton'),
    progress: t('In progress', 'Nagpadayon'),
    done: t('Finished', 'Nahuman na'),
  };
  return (
    <Page title={title}>
      {guide ? (
        <StatusCard guide={guide} t={t} label={t('REGISTRATION STATUS', 'KAHIMTANG SA REHISTRO')} refreshing={loading}
          onRefresh={() => { void load(); void refreshAccountStatus(); }}
          extra={correction ? <>
            {correction.note ? <Notice tone="warning">{t('Staff reason: ', 'Rason sa staff: ')}{correction.note}</Notice> : null}
            {correction.targets.length && registration ? (
              <View style={{ gap: 4 }}>
                <Txt variant="small">{t('Correct these:', 'Tul-ira kini:')}</Txt>
                {correction.targets.map((target) => (
                  <View key={target} style={s.row}><CircleAlert size={16} color={c.error} /><Txt variant="small" style={{ flex: 1, color: c.error }}>{correctionTargetLabel(registration, target, t)}</Txt></View>
                ))}
              </View>
            ) : null}
          </> : null} />
      ) : null}
      {recoveryWithoutIntake && intakes ? (
        <Card style={{ gap: 10 }}>
          <Badge tone="warning">{t('Account recovery', 'Pagbawi sa account')}</Badge>
          <RegistrationRecovery t={t} canSendEvidence={beneficiary?.phoneVerified} />
        </Card>
      ) : null}
      {loading && !intakes ? <LoadingSkeleton label={t('Loading your requests…', 'Gi-load ang imong mga request…')} lines={3} /> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {intakes && !cards.length && isLinked(beneficiary) ? <EmptyState icon={FileText} title={t('No requests yet', 'Wala pay request')} /> : null}
      {REQUEST_GROUPS.map((group) => {
        const inGroup = cards.filter((card) => card.group === group);
        return inGroup.length ? <View key={group} style={{ gap: 12 }}>
          <SectionHeader title={groupTitles[group]} />
          {inGroup.map((card) => card.node)}
        </View> : null;
      })}
      <SectionHeader title={t('Start a new request', 'Pagsugod og bag-ong request')} />
      <Button icon={BookOpen} variant="outline" onPress={() => router.push('/apply')}>{t('Apply for a program', 'Pag-apply og programa')}</Button>
      <Button icon={HeartHandshake} variant="outline" onPress={() => router.push('/requests/burial')}>{t('New burial assistance request', 'Bag-ong request sa burial assistance')}</Button>
      <Button icon={RefreshCw} variant="ghost" loading={loading} onPress={() => void load()}>{t('Refresh', 'I-refresh')}</Button>
    </Page>
  );
}

/** Icon, then the title and subtitle across the full width; the status badge on its own line below, so a long status
 * never squeezes the title into a narrow column. */
function RequestHeader({ icon: Icon, title, subtitle, badge }: { icon: LucideIcon; title: string; subtitle?: string;
  badge: { label: string; tone: 'info' | 'warning' | 'success' | 'error' | 'neutral' } }) {
  return (
    <View style={{ gap: 8 }}>
      <View style={[s.row, { alignItems: 'flex-start' }]}>
        <Icon size={22} color={c.primary} style={{ marginTop: 2 }} />
        <View style={{ flex: 1, gap: 2 }}>
          <Txt variant="label">{title}</Txt>
          {subtitle ? <Txt variant="small">{subtitle}</Txt> : null}
        </View>
      </View>
      <View style={{ alignSelf: 'flex-start' }}><Badge tone={badge.tone}>{badge.label}</Badge></View>
    </View>
  );
}

/** Starts a new burial request with a finished one's details, after a confirmation; the earlier one stays listed. */
function RequestAgainButton({ t, prefill }: { t: Translate; prefill: BurialPrefill }) {
  const [asking, setAsking] = useState(false);
  return <>
    <Button variant="outline" icon={RotateCcw} onPress={() => setAsking(true)}>{t('Request again', 'Mag-request pag-usab')}</Button>
    <ConfirmationModal visible={asking}
      title={t('Start a new burial request?', 'Magsugod og bag-ong burial request?')}
      message={t('Your earlier request and its letter stay in My requests. The new request starts with the same details; attach the documents again.',
        'Ang imong nauna nga request ug ang sulat niini magpabilin sa Akong mga request. Ang bag-ong request magsugod sa parehas nga detalye; i-attach pag-usab ang mga dokumento.')}
      cancelLabel={t('Cancel', 'Kanselahon')} confirmLabel={t('Start new request', 'Sugdi ang bag-ong request')}
      onCancel={() => setAsking(false)}
      onConfirm={() => { setAsking(false); router.push({ pathname: '/requests/burial', params: { ...prefill } }); }} />
  </>;
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  thumb: { width: 48, height: 48, borderRadius: 8, backgroundColor: c.primarySoft },
  thumbSmall: { width: 32, height: 32, borderRadius: 6, backgroundColor: c.primarySoft },
  savedRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  flagged: { borderWidth: 1.5, borderColor: c.error },
  track: { height: 8, borderRadius: 4, backgroundColor: c.outline, overflow: 'hidden' },
  bar: { height: 8, borderRadius: 4, backgroundColor: c.primary },
  check: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 4 },
  box: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: c.primary, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: c.primary },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: c.primary, alignItems: 'center', justifyContent: 'center' },
  radioOn: { backgroundColor: c.primary },
  chosen: { borderColor: c.primary, backgroundColor: c.primarySoft },
  selfie: { width: 140, height: 180, borderRadius: 16 },
});
