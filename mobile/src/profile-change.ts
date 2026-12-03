import type { Intake } from './api';
import type { RequestGroup } from './my-requests';

/**
 * Changes to a linked beneficiary's official record go to staff as a request; only their approval changes the record.
 * The server says it accepts these with the `profile_change_requests` feature; until then the app shows the record
 * read-only and points to the barangay office.
 */
export const PROFILE_FIELDS = ['firstName', 'middleName', 'lastName', 'birthDate', 'address', 'barangayId'] as const;
export type ProfileField = typeof PROFILE_FIELDS[number];
export type ProfileValues = Record<ProfileField, string>;
export type ProfileChanges = Partial<ProfileValues>;

const clean = (value: unknown) => typeof value === 'string' ? value.trim() : '';

/** The official values as the form edits them (birth date as YYYY-MM-DD). */
export function profileValues(record: Partial<Record<ProfileField, string | null | undefined>>): ProfileValues {
  return {
    firstName: clean(record.firstName), middleName: clean(record.middleName), lastName: clean(record.lastName),
    birthDate: clean(record.birthDate).slice(0, 10), address: clean(record.address), barangayId: clean(record.barangayId),
  };
}

/** Only the fields that differ from the official record. */
export function profileChanges(current: ProfileValues, draft: ProfileValues): ProfileChanges {
  const changes: ProfileChanges = {};
  for (const field of PROFILE_FIELDS) if (clean(draft[field]) !== current[field]) changes[field] = clean(draft[field]);
  return changes;
}

/** What the office asks for with each kind of change: an ID or birth certificate for who you are, proof of residency for a move. */
export function documentsNeeded(changes: ProfileChanges): { identity: boolean; residency: boolean } {
  return {
    identity: 'firstName' in changes || 'middleName' in changes || 'lastName' in changes || 'birthDate' in changes,
    residency: 'barangayId' in changes,
  };
}

/** Problems that keep the request from being sent, before it reaches the office. */
export function profileChangeProblems(changes: ProfileChanges, reason: string, documentTypes: string[]): ('no_change' | 'reason' | 'identity_document' | 'residency_document' | 'name' | 'birth_date' | 'address')[] {
  const problems: ReturnType<typeof profileChangeProblems> = [];
  if (!Object.keys(changes).length) problems.push('no_change');
  if (('firstName' in changes && !changes.firstName) || ('lastName' in changes && !changes.lastName)) problems.push('name');
  if ('birthDate' in changes && !/^\d{4}-\d{2}-\d{2}$/.test(changes.birthDate ?? '')) problems.push('birth_date');
  if ('address' in changes && (changes.address ?? '').length < 5) problems.push('address');
  const length = reason.trim().length;
  if (length < 10 || length > 500) problems.push('reason');
  const needed = documentsNeeded(changes);
  if (needed.identity && !documentTypes.some((type) => ['VALID_ID', 'BIRTH_CERTIFICATE', 'OTHER'].includes(type))) problems.push('identity_document');
  if (needed.residency && !documentTypes.some((type) => ['BARANGAY_CERTIFICATE', 'PROOF_OF_RESIDENCY'].includes(type))) problems.push('residency_document');
  return problems;
}

/** A profile change request as sent and as the office keeps it. */
export function profileChangeOf(intake: Pick<Intake, 'details'>): { changes: ProfileChanges; reason: string; current: ProfileChanges } {
  const details = intake.details as unknown as { changes?: ProfileChanges; reason?: string; current?: ProfileChanges } | undefined;
  return { changes: { ...(details?.changes ?? {}) }, reason: details?.reason ?? '', current: { ...(details?.current ?? {}) } };
}

/** The open request (waiting or returned), if any: only one at a time. */
export function openProfileChange(intakes: Intake[] | null | undefined): Intake | null {
  return intakes?.find((item) => item.kind === 'PROFILE_CHANGE' && (item.status === 'SUBMITTED' || item.status === 'CORRECTION')) ?? null;
}

export type EditProfileMode = 'link_request' | 'read_only' | 'request' | 'pending' | 'correction';
/**
 * Not linked: the form edits the link request, as before. Linked: a server without change requests shows the record
 * read-only; one with them shows the open request (waiting, or returned to fix) or offers a new one.
 */
export function editProfileMode({ shared, linked, changeRequests, open }: { shared: boolean; linked: boolean; changeRequests: boolean; open: Intake | null }): EditProfileMode {
  if (!shared || !linked) return 'link_request';
  if (!changeRequests) return 'read_only';
  if (open?.status === 'SUBMITTED') return 'pending';
  if (open?.status === 'CORRECTION') return 'correction';
  return 'request';
}

export function profileChangeGroup(status: string): RequestGroup {
  return status === 'CORRECTION' ? 'action' : status === 'SUBMITTED' ? 'progress' : 'done';
}
