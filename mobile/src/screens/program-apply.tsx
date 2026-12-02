import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { router, useFocusEffect } from 'expo-router';
import { BookOpen, Check, CircleAlert, FileText, Send, Upload } from 'lucide-react-native';
import { Badge, Button, Card, EmptyState, go, LoadingSkeleton, Notice, Page, SectionHeader, Txt, usePullRefresh } from '../components';
import {
  ApiRequestError, MAX_DOCUMENT_BYTES, getOpenPrograms, isLinked, submitProgramEnrollment,
  type BeneficiaryDocument, type DocumentType, type OpenProgram, type ProgramRequirement,
} from '../api';
import { formatDocumentType } from '../format';
import { useAccountStatus, useDemo } from '../state';
import { applicationAction, applicationActionLabel, canUseRecord } from '../account-state';
import { friendlyError } from '../errors';
import { AccountStatusCard } from './home';
import { colors as c } from '../theme';
import type { Translate } from '../format';


const normalize = (value: string | null | undefined) => value?.trim().toLowerCase().replace(/\s+/g, ' ') ?? '';
export const requirementLabel = (requirement: ProgramRequirement, t: Translate) => requirement.documentName || formatDocumentType(requirement.docType, t);
/** A requirement already on the record: received or accepted, and for a named document, the same name. */
export const onRecord = (requirement: ProgramRequirement, documents: BeneficiaryDocument[]) => documents.some((document) =>
  document.docType === requirement.docType && ['received', 'accepted'].includes(document.status)
  && (!requirement.documentName || normalize(document.documentName) === normalize(requirement.documentName)));

/** An enrollment's review status as the beneficiary reads it, with the badge tone. */
export function enrollmentStatus(status: string, t: Translate) {
  if (status === 'approved') return { label: t('Approved', 'Naaprobahan'), tone: 'success' as const };
  if (status === 'rejected') return { label: t('Not approved', 'Wala naaprobahi'), tone: 'error' as const };
  if (status === 'needs_correction') return { label: t('Needs correction', 'Kinahanglan tul-iron'), tone: 'error' as const };
  if (status === 'for_validation') return { label: t('Under review', 'Gisusi'), tone: 'info' as const };
  if (status === 'suspended' || status === 'withdrawn') return { label: t('Not active', 'Dili aktibo'), tone: 'neutral' as const };
  return { label: t('Sent for review', 'Napadala para sa pagsusi'), tone: 'info' as const };
}

export function errorText(cause: unknown, t: Translate) {
  if (!(cause instanceof ApiRequestError)) return t('Something went wrong. Try again.', 'Naay sayop. Sulayi pag-usab.');
  if (cause.code === 'MISSING_REQUIRED_DOCUMENTS') {
    // Name exactly what the office still lacks, as it counted the record.
    const types = Array.isArray(cause.details?.missingDocumentTypes) ? cause.details.missingDocumentTypes as string[] : [];
    const names = Array.isArray(cause.details?.missingOtherDocumentNames) ? cause.details.missingOtherDocumentNames as string[] : [];
    const missing = [...types.filter((type) => type !== 'OTHER' || !names.length).map((type) => formatDocumentType(type.toLowerCase(), t)), ...names];
    return missing.length
      ? t(`The office still needs: ${missing.join(', ')}. Send them, then apply again.`, `Kulang pa sa opisina: ${missing.join(', ')}. Ipadala kini, unya pag-apply pag-usab.`)
      : t('The office does not have every required document yet. Send the missing ones, then apply again.', 'Wala pa sa opisina ang tanang gikinahanglang dokumento. Ipadala ang kulang, unya pag-apply pag-usab.');
  }
  if (cause.code.startsWith('PROGRAM_')) return t('This program is not accepting applications right now.', 'Dili modawat og aplikasyon kini nga programa karon.');
  if (cause.code === 'LINK_REQUIRED') return t('The barangay office has not linked your account yet.', 'Wala pa i-link sa barangay office ang imong account.');
  if (cause.code === 'DOCUMENT_TOO_LARGE') return t('Choose a file up to 5 MB.', 'Pagpili og file nga hangtod 5 MB.');
  return friendlyError(cause, t);
}

function Requirement({ requirement, have, t }: { requirement: ProgramRequirement; have: boolean | null; t: Translate }) {
  return (
    <View style={s.row} accessibilityLabel={`${requirementLabel(requirement, t)}${have === null ? '' : `: ${have ? t('on your record', 'naa na sa imong rekord') : t('not sent yet', 'wala pa napadala')}`}`}>
      {have ? <Check size={16} color={c.green} /> : <CircleAlert size={16} color={c.muted} />}
      <Txt variant="small" style={{ flex: 1, color: have ? c.text : c.muted }}>{requirementLabel(requirement, t)}</Txt>
    </View>
  );
}

/** The Programs tab: the same screen, as a tab without a back button. */
export function ProgramsTabScreen() {
  return <ProgramApplyScreen asTab />;
}

/**
 * Programs: my applications with their saved status, then the programs accepting applications. Sends missing
 * documents, then applies (POST /beneficiaries/me/enrollments); the application goes to the office's enrollment
 * review on the web app, and its status comes back with the overview. One application per program (server-enforced).
 */
export function ProgramApplyScreen({ asTab = false }: { asTab?: boolean } = {}) {
  const { accessToken, beneficiary, documents, overview, refreshDocuments, refreshOverview, submitDocument, t } = useDemo();
  const status = useAccountStatus();
  const [programs, setPrograms] = useState<OpenProgram[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState<{ key: string; text: string } | null>(null);
  const [notice, setNotice] = useState('');
  const active = useRef(true);
  const linked = isLinked(beneficiary) && canUseRecord(status);

  const load = useCallback(async () => {
    if (!accessToken) return;
    setLoadError('');
    try {
      const open = await getOpenPrograms(accessToken);
      if (active.current) setPrograms(open);
    } catch (cause) {
      if (active.current) setLoadError(errorText(cause, t));
    }
  }, [accessToken, t]);
  useEffect(() => {
    active.current = true;
    void load();
    if (linked) { void refreshDocuments(); void refreshOverview(); }
    return () => { active.current = false; };
  }, [load, linked]);
  // Staff review applications on the web app; opening the tab again reads their decisions (at most every 30 seconds).
  const lastRead = useRef(Date.now());
  useFocusEffect(useCallback(() => {
    if (!linked || Date.now() - lastRead.current < 30_000) return;
    lastRead.current = Date.now();
    void refreshOverview();
  }, [linked]));
  usePullRefresh(() => Promise.all([load(), linked ? refreshOverview() : null, linked ? refreshDocuments() : null]));

  const apply = async (program: OpenProgram) => {
    if (!accessToken || busy) return;
    const key = `apply:${program.id}`;
    setBusy(key); setError(null); setNotice('');
    try {
      await submitProgramEnrollment(accessToken, program.id);
      await refreshOverview();
      if (active.current) setNotice(t(`${program.name}: sent to the office for review. Staff will approve your enrollment.`, `${program.name}: napadala sa opisina para sa pagsusi. Ang staff ang mo-aprobar sa imong enrollment.`));
    } catch (cause) {
      if (active.current) setError({ key, text: errorText(cause, t) });
      if (cause instanceof ApiRequestError && cause.code === 'MISSING_REQUIRED_DOCUMENTS') void refreshDocuments();
    } finally {
      if (active.current) setBusy('');
    }
  };

  const send = async (program: OpenProgram, requirement: ProgramRequirement) => {
    const key = `send:${program.id}:${requirement.docType}:${requirement.documentName ?? ''}`;
    if (busy) return;
    setError(null); setNotice('');
    let file: DocumentPicker.DocumentPickerAsset | undefined;
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/jpeg', 'image/png'], multiple: false, copyToCacheDirectory: true });
      if (result.canceled) return;
      file = result.assets[0];
    } catch {
      setError({ key, text: t('The file could not be read. Choose it again.', 'Wala mabasa ang file. Pilia kini pag-usab.') });
      return;
    }
    if (!file) return;
    if ((file.size ?? 0) > MAX_DOCUMENT_BYTES) { setError({ key, text: t('Choose a file up to 5 MB.', 'Pagpili og file nga hangtod 5 MB.') }); return; }
    setBusy(key);
    try {
      await submitDocument(file, requirement.docType as DocumentType, undefined, requirement.documentName ?? undefined);
      if (active.current) setNotice(t(`Sent: ${requirementLabel(requirement, t)}.`, `Napadala: ${requirementLabel(requirement, t)}.`));
    } catch (cause) {
      if (active.current) setError({ key, text: errorText(cause, t) });
    } finally {
      if (active.current) setBusy('');
    }
  };

  const title = asTab ? t('Programs', 'Mga programa') : t('Choose a program', 'Pagpili og programa');
  const page = (children: React.ReactNode) => <Page title={title} tabs={asTab} back={asTab ? false : undefined}>{children}</Page>;
  if (!accessToken || !beneficiary) return page(<Notice>{t('Log in first.', 'Log in una.')}</Notice>);
  if (loadError && !programs) {
    return page(<><Notice tone="error">{loadError}</Notice><Button variant="outline" onPress={() => void load()}>{t('Try again', 'Sulayi pag-usab')}</Button></>);
  }
  if (!programs) return page(<LoadingSkeleton label={t('Loading programs…', 'Gi-load ang mga programa…')} lines={4} />);

  const enrollments = linked ? overview?.enrollments ?? [] : [];
  // Programs already applied for come first, with their review status.
  const applied = enrollments.filter((enrollment) => enrollment.status !== 'needs_correction');
  const open = programs.filter((program) => !applied.some((enrollment) => enrollment.program.id === program.id));
  return page(
    <>
      {/* Applying needs the beneficiary record; before the link the programs are shown for reference only. */}
      {!linked ? <AccountStatusCard status={status} /> : (
        <Txt variant="small">
          {t('Send every required document, then apply. Your application goes to your barangay office for review, and you see the decision here.',
            'Ipadala ang tanang gikinahanglang dokumento, unya pag-apply. Mosulod ang imong aplikasyon sa barangay office para sa pagsusi, ug makita nimo dinhi ang desisyon.')}
        </Txt>
      )}
      {notice ? <Notice tone="success">{notice}</Notice> : null}

      {linked ? <SectionHeader title={t('My applications', 'Akong mga aplikasyon')} /> : null}
      {linked && applied.length === 0 && !enrollments.length ? (
        <Card><Txt variant="small">{t('You are not currently enrolled in an assistance program.', 'Wala ka pa ma-enroll sa bisan unsang programa sa ayuda.')}</Txt></Card>
      ) : null}
      {applied.map((enrollment) => {
        const action = applicationAction(enrollment, { open: programs.some((program) => program.id === enrollment.program.id), submitting: false });
        const label = applicationActionLabel(action, t);
        return (
          <Card key={enrollment.id} style={{ gap: 8 }}>
            <View style={[s.row, { alignItems: 'flex-start' }]}>
              <Txt variant="label" style={{ flex: 1 }}>{enrollment.program.name}</Txt>
              <Badge tone={label.tone}>{label.label}</Badge>
            </View>
            {enrollment.reviewNotes ? <Txt variant="small">{action.kind === 'rejected' ? `${t('Staff reason', 'Rason sa staff')}: ` : ''}{enrollment.reviewNotes}</Txt> : null}
          </Card>
        );
      })}
      {linked ? (
        <View style={{ gap: 10 }}>
          <Button variant="outline" icon={FileText} onPress={() => go('enrollment-documents')}>{t('My documents', 'Akong mga dokumento')}</Button>
          {enrollments.length > 0 ? <Button variant="ghost" onPress={() => go('enrollment-status')}>{t('Application details', 'Detalye sa aplikasyon')}</Button> : null}
        </View>
      ) : null}

      <SectionHeader title={t('Programs accepting applications', 'Mga programa nga nagdawat og aplikasyon')} />
      {open.length === 0 ? (
        <EmptyState icon={BookOpen} title={t('No other programs are open', 'Walay laing programa nga bukas')}
          body={t('New programs appear here when the office opens applications.', 'Makita dinhi ang bag-ong programa inig abli sa opisina og aplikasyon.')} />
      ) : open.map((program) => {
        const returned = enrollments.find((enrollment) => enrollment.program.id === program.id && enrollment.status === 'needs_correction');
        const missing = linked && documents ? program.requirements.filter((requirement) => !onRecord(requirement, documents)) : [];
        const applyKey = `apply:${program.id}`;
        return (
          <Card key={program.id} style={{ gap: 10, ...(returned ? s.flagged : {}) }}>
            <Txt variant="label">{program.name}</Txt>
            {returned ? <Notice tone="warning">{t('Staff returned your application: ', 'Gibalik sa staff ang imong aplikasyon: ')}{returned.reviewNotes ?? ''}</Notice> : null}
            <Txt variant="caption" style={{ color: c.muted }}>{t('REQUIRED DOCUMENTS', 'GIKINAHANGLANG DOKUMENTO')}</Txt>
            {program.requirements.length === 0 ? <Txt variant="small">{t('No documents required.', 'Walay gikinahanglang dokumento.')}</Txt> : null}
            {program.requirements.map((requirement) => {
              const have = linked && documents ? onRecord(requirement, documents) : null;
              const key = `send:${program.id}:${requirement.docType}:${requirement.documentName ?? ''}`;
              return (
                <View key={key} style={{ gap: 6 }}>
                  <Requirement requirement={requirement} have={have} t={t} />
                  {have === false ? (
                    <Button variant="outline" icon={Upload} loading={busy === key} disabled={!!busy && busy !== key} onPress={() => void send(program, requirement)}>
                      {t(`Send ${requirementLabel(requirement, t)}`, `Ipadala ang ${requirementLabel(requirement, t)}`)}
                    </Button>
                  ) : null}
                  {error?.key === key ? <Notice tone="error">{error.text}</Notice> : null}
                </View>
              );
            })}
            {linked ? (
              <>
                {/* The office decides whether the documents are complete; a mismatch here must not block applying. */}
                <Button icon={Send} loading={busy === applyKey} disabled={!!busy} onPress={() => void apply(program)}>
                  {busy === applyKey ? applicationActionLabel({ kind: 'submitting' }, t).label
                    : returned ? t('Resubmit application', 'Ipadala pag-usab ang aplikasyon') : t('Apply now', 'Pag-apply karon')}
                </Button>
                {missing.length > 0 ? <Txt variant="small" style={{ textAlign: 'center' }}>{t('Send the documents not marked ✓ first, or apply to check with the office.', 'Ipadala una ang mga dokumento nga walay ✓, o pag-apply aron masusi sa opisina.')}</Txt> : null}
              </>
            ) : null}
            {error?.key === applyKey ? <Notice tone="error">{error.text}</Notice> : null}
          </Card>
        );
      })}
    </>,
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  flagged: { borderWidth: 1.5, borderColor: c.error },
});
