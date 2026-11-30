import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { BookOpen, Check, CircleAlert, ClipboardList, Upload } from 'lucide-react-native';
import { Badge, Button, Card, EmptyState, LoadingSkeleton, Notice, Page, ScreenIntro, SectionHeader, Txt } from '../components';
import {
  ApiRequestError, MAX_DOCUMENT_BYTES, applyForProgram, getOpenPrograms, getProgramApplications, isLinked,
  type BeneficiaryDocument, type DocumentType, type OpenProgram, type ProgramApplication, type ProgramRequirement,
} from '../api';
import { formatDocumentType } from '../format';
import { useDemo } from '../state';
import { colors as c } from '../theme';

type Translate = (en: string, bs: string) => string;

const normalize = (value: string | null | undefined) => value?.trim().toLowerCase().replace(/\s+/g, ' ') ?? '';
export const requirementLabel = (requirement: ProgramRequirement, t: Translate) => requirement.documentName || formatDocumentType(requirement.docType, t);
/** A requirement already on the record: received or accepted, and for a named document, the same name. */
export const onRecord = (requirement: ProgramRequirement, documents: BeneficiaryDocument[]) => documents.some((document) =>
  document.docType === requirement.docType && ['received', 'accepted'].includes(document.status)
  && (!requirement.documentName || normalize(document.documentName) === normalize(requirement.documentName)));

/** What the beneficiary sees for each application, with the badge tone. */
export function applicationStatus(application: Pick<ProgramApplication, 'status' | 'enrollment'>, t: Translate) {
  if (application.status === 'WAITING_LINK') return { label: t('Waiting for your account link', 'Naghulat sa pag-link sa imong account'), tone: 'warning' as const };
  if (application.status === 'WAITING_DOCUMENTS') return { label: t('Send the missing documents', 'Ipadala ang kulang nga dokumento'), tone: 'error' as const };
  if (application.status === 'CLOSED') return { label: t('Program closed', 'Sirado na ang programa'), tone: 'neutral' as const };
  const status = application.enrollment?.status;
  if (status === 'approved') return { label: t('Approved', 'Naaprobahan'), tone: 'success' as const };
  if (status === 'rejected') return { label: t('Not approved', 'Wala naaprobahi'), tone: 'error' as const };
  if (status === 'needs_correction') return { label: t('Needs correction', 'Kinahanglan tul-iron'), tone: 'error' as const };
  if (status === 'for_validation') return { label: t('Under review', 'Gisusi'), tone: 'info' as const };
  return { label: t('Sent for review', 'Napadala para sa pagsusi'), tone: 'info' as const };
}

function errorText(cause: unknown, t: Translate) {
  if (cause instanceof ApiRequestError && cause.code === 'PROGRAM_NOT_ACCEPTING_APPLICATIONS') return t('This program is no longer accepting applications.', 'Dili na modawat og aplikasyon kini nga programa.');
  if (cause instanceof ApiRequestError && cause.code === 'NETWORK_ERROR') return t('Check your connection and try again.', 'Susiha ang koneksyon ug sulayi pag-usab.');
  if (cause instanceof ApiRequestError && cause.code === 'DOCUMENT_TOO_LARGE') return t('Choose a file up to 5 MB.', 'Pagpili og file nga hangtod 5 MB.');
  if (cause instanceof ApiRequestError && cause.message) return cause.message;
  return t('Something went wrong. Try again.', 'Naay sayop. Sulayi pag-usab.');
}

function Requirements({ requirements, documents, t }: { requirements: ProgramRequirement[]; documents: BeneficiaryDocument[] | null; t: Translate }) {
  if (!requirements.length) return <Txt variant="small">{t('No documents required.', 'Walay gikinahanglang dokumento.')}</Txt>;
  return (
    <View style={{ gap: 6 }}>
      {requirements.map((requirement) => {
        const have = documents ? onRecord(requirement, documents) : false;
        return (
          <View key={`${requirement.docType}:${requirement.documentName ?? ''}`} style={s.row}
            accessibilityLabel={`${requirementLabel(requirement, t)}: ${have ? t('on your record', 'naa na sa imong rekord') : t('not sent yet', 'wala pa napadala')}`}>
            {have ? <Check size={16} color={c.green} /> : <CircleAlert size={16} color={c.muted} />}
            <Txt variant="small" style={{ flex: 1, color: have ? c.text : c.muted }}>{requirementLabel(requirement, t)}</Txt>
          </View>
        );
      })}
    </View>
  );
}

/** Documents → Choose a program and apply. Linked accounts with every document go straight to enrollment review. */
export function ProgramApplyScreen() {
  const { accessToken, beneficiary, documents, refreshDocuments, submitDocument, t } = useDemo();
  const [programs, setPrograms] = useState<OpenProgram[] | null>(null);
  const [applications, setApplications] = useState<ProgramApplication[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState<{ key: string; text: string } | null>(null);
  const [notice, setNotice] = useState('');
  const active = useRef(true);
  const linked = isLinked(beneficiary);

  const load = useCallback(async () => {
    if (!accessToken) return;
    setLoadError('');
    try {
      const [open, mine] = await Promise.all([getOpenPrograms(accessToken), getProgramApplications(accessToken)]);
      if (active.current) { setPrograms(open); setApplications(mine); }
    } catch (cause) {
      if (active.current) setLoadError(errorText(cause, t));
    }
  }, [accessToken, t]);
  useEffect(() => {
    active.current = true;
    void load();
    if (linked) void refreshDocuments();
    return () => { active.current = false; };
  }, [load, linked]);

  const apply = async (program: OpenProgram) => {
    if (!accessToken || busy) return;
    setBusy(`apply:${program.id}`); setError(null); setNotice('');
    try {
      const next = await applyForProgram(accessToken, program.id);
      if (!active.current) return;
      setApplications(next);
      const status = next.find((item) => item.program.id === program.id)?.status;
      setNotice(status === 'SUBMITTED'
        ? t(`${program.name}: sent to the office for review.`, `${program.name}: napadala sa opisina para sa pagsusi.`)
        : status === 'WAITING_DOCUMENTS'
          ? t(`${program.name}: send the missing documents below. It goes to review once they are all in.`, `${program.name}: ipadala ang kulang nga dokumento sa ubos. Mosulod kini sa pagsusi inig kompleto.`)
          : t(`${program.name}: saved. It goes to review after the office links your account.`, `${program.name}: natipig. Mosulod kini sa pagsusi human i-link sa opisina ang imong account.`));
    } catch (cause) {
      if (active.current) setError({ key: `apply:${program.id}`, text: errorText(cause, t) });
    } finally {
      if (active.current) setBusy('');
    }
  };

  const send = async (requirement: ProgramRequirement) => {
    const key = `send:${requirement.docType}:${requirement.documentName ?? ''}`;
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
      // The office moves a complete application to review as the document arrives.
      if (accessToken) { const mine = await getProgramApplications(accessToken); if (active.current) setApplications(mine); }
      if (active.current) setNotice(t(`Sent: ${requirementLabel(requirement, t)}.`, `Napadala: ${requirementLabel(requirement, t)}.`));
    } catch (cause) {
      if (active.current) setError({ key, text: errorText(cause, t) });
    } finally {
      if (active.current) setBusy('');
    }
  };

  const title = t('Choose a program', 'Pagpili og programa');
  if (!accessToken || !beneficiary) return <Page title={title}><Notice>{t('Log in first.', 'Log in una.')}</Notice></Page>;
  if (loadError && !programs) {
    return <Page title={title}><Notice tone="error">{loadError}</Notice><Button variant="outline" onPress={() => void load()}>{t('Try again', 'Sulayi pag-usab')}</Button></Page>;
  }
  if (!programs || !applications) return <Page title={title}><LoadingSkeleton label={t('Loading programs…', 'Gi-load ang mga programa…')} lines={4} /></Page>;

  const applied = new Set(applications.map((item) => item.program.id));
  const available = programs.filter((program) => !applied.has(program.id));
  return (
    <Page title={title}>
      <ScreenIntro icon={ClipboardList} title={t('Choose a program and apply', 'Pagpili og programa ug pag-apply')}
        subtitle={linked
          ? t('When every required document is on your record, your application goes to the office for review. Staff approve the enrollment.',
            'Kung kompleto na ang tanang gikinahanglang dokumento sa imong rekord, mosulod ang imong aplikasyon sa opisina para sa pagsusi. Ang staff ang mo-aprobar sa enrollment.')
          : t('Your application waits until the barangay office links your account. You can send the documents after that.',
            'Maghulat ang imong aplikasyon hangtod i-link sa barangay office ang imong account. Makapadala ka sa mga dokumento human ana.')} />
      {notice ? <Notice tone="success">{notice}</Notice> : null}

      {applications.length > 0 && <SectionHeader title={t('My applications', 'Akong mga aplikasyon')} />}
      {applications.map((application) => {
        const status = applicationStatus(application, t);
        return (
          <Card key={application.id} style={{ gap: 10 }}>
            <View style={[s.row, { alignItems: 'flex-start' }]}>
              <Txt variant="label" style={{ flex: 1 }}>{application.program.name}</Txt>
              <Badge tone={status.tone}>{status.label}</Badge>
            </View>
            {application.status === 'WAITING_DOCUMENTS' && application.missing.map((requirement) => {
              const key = `send:${requirement.docType}:${requirement.documentName ?? ''}`;
              return (
                <View key={key} style={{ gap: 6 }}>
                  <Button variant="outline" icon={Upload} loading={busy === key} disabled={!!busy && busy !== key} onPress={() => void send(requirement)}>
                    {t(`Send ${requirementLabel(requirement, t)}`, `Ipadala ang ${requirementLabel(requirement, t)}`)}
                  </Button>
                  {error?.key === key ? <Notice tone="error">{error.text}</Notice> : null}
                </View>
              );
            })}
            {application.status === 'WAITING_LINK' && <Requirements requirements={application.program.requirements} documents={null} t={t} />}
            {application.enrollment?.reviewNotes ? <Notice tone="warning">{application.enrollment.reviewNotes}</Notice> : null}
          </Card>
        );
      })}

      <SectionHeader title={t('Programs accepting applications', 'Mga programa nga nagdawat og aplikasyon')} />
      {available.length === 0 ? (
        <EmptyState icon={BookOpen} title={t('No other programs are open', 'Walay laing programa nga bukas')}
          body={t('New programs appear here when the office opens applications.', 'Makita dinhi ang bag-ong programa inig abli sa opisina og aplikasyon.')} />
      ) : available.map((program) => (
        <Card key={program.id} style={{ gap: 10 }}>
          <Txt variant="label">{program.name}</Txt>
          {program.description ? <Txt variant="small">{program.description}</Txt> : null}
          {program.applicationEndDate ? <Txt variant="small">{t(`Apply until ${program.applicationEndDate}`, `Pag-apply hangtod ${program.applicationEndDate}`)}</Txt> : null}
          <Txt variant="caption" style={{ color: c.muted }}>{t('REQUIRED DOCUMENTS', 'GIKINAHANGLANG DOKUMENTO')}</Txt>
          <Requirements requirements={program.requirements} documents={linked ? documents : null} t={t} />
          <Button loading={busy === `apply:${program.id}`} disabled={!!busy && busy !== `apply:${program.id}`} onPress={() => void apply(program)}>
            {t('Apply for this program', 'Pag-apply niini nga programa')}
          </Button>
          {error?.key === `apply:${program.id}` ? <Notice tone="error">{error.text}</Notice> : null}
        </Card>
      ))}
    </Page>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
