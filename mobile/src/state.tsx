import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  ApiRequestError,
  getBeneficiaryOverview,
  getCurrentBeneficiary,
  getWalletOverview,
  getNotifications,
  markNotificationRead,
  updateProfile,
  getDocuments,
  uploadDocument,
  getBiometrics,
  giveBiometricConsent,
  revokeBiometricConsent,
  saveAssistantMessages,
  isLinked,
  getIntakes,
  IS_SHARED_BACKEND,
  configureOfficeChatStore,
  setServerFeatures,
  type OfficeChat,
  type BiometricOverview,
  type BiometricConsentInput,
  type Beneficiary,
  type BeneficiaryOverview,
  type WalletOverview,
  type BeneficiaryNotification,
  type ProfileUpdate,
  type BeneficiaryDocument,
  type DocumentType,
  clearSessionEnded,
  markSessionEnded,
} from './api';
import type { DocumentPickerAsset } from 'expo-document-picker';
import { accountStatus, type RegistrationStatus } from './account-state';
import { clearStoredToken, getStoredSession, loadOfficeChats, markReturningDevice, saveOfficeChats, storeToken } from './session-storage';
import { clearConfirmedRecords, loadConfirmedRecords, saveConfirmedRecords } from './records-cache';

type Language = 'en' | 'bs';
type RecordSource = 'profile' | 'registration' | 'overview' | 'wallet' | 'documents' | 'face' | 'notices';
export type RegistrationInfo = {
  firstName: string;
  middleName: string;
  lastName: string;
  birthDate: string;
  sex: string;
  address: string;
  barangayId: string;
  idType: string;
  idNumber: string;
  /** Chosen at sign-up and saved right after the code is verified; kept in memory only. */
  password: string;
  /** DSWD program the person reports at sign-up; staff confirm it. */
  programCode: string;
  otherProgramName: string;
  memberReference: string;
  /** Photo of the front of the ID, kept on the phone until the account is verified. */
  idPhoto: { uri: string; name: string; mimeType: string; size?: number } | null;
  /** Fields filled in from the ID photo, so screens can ask the person to double-check them. */
  fromId: Partial<Record<'firstName' | 'middleName' | 'lastName' | 'birthDate' | 'address' | 'idNumber', boolean>>;
};
const emptyRegistration: RegistrationInfo = {
  firstName: '',
  middleName: '',
  lastName: '',
  birthDate: '',
  sex: '',
  address: '',
  barangayId: '',
  idType: '',
  idNumber: '',
  password: '',
  programCode: '',
  otherProgramName: '',
  memberReference: '',
  idPhoto: null,
  fromId: {},
};
type DemoState = {
  language: Language;
  setLanguage: (value: Language) => void;
  phone: string;
  setPhone: (value: string) => void;
  accessToken: string;
  beneficiary: Beneficiary | null;
  saveProfile: (input: ProfileUpdate) => Promise<Beneficiary | null>;
  /** Applies a beneficiary record the server just returned (password or email changes). */
  saveBeneficiary: (value: Beneficiary) => void;
  /** Saves an assistant exchange when the server supports chat history; failures are ignored. */
  saveChat: (messages: { role: 'user' | 'assistant'; text: string }[]) => void;
  documents: BeneficiaryDocument[] | null;
  documentsLoading: boolean;
  documentsError: boolean;
  refreshDocuments: () => Promise<void>;
  submitDocument: (file: DocumentPickerAsset, docType: DocumentType, replacesDocumentId?: string, documentName?: string) => Promise<BeneficiaryDocument | null>;
  overview: BeneficiaryOverview | null;
  overviewLoading: boolean;
  overviewError: boolean;
  refreshOverview: () => Promise<void>;
  wallet: WalletOverview | null;
  walletLoading: boolean;
  walletError: boolean;
  refreshWallet: () => Promise<void>;
  authLoading: boolean;
  authError: boolean;
  startSession: (token: string, beneficiary: Beneficiary) => Promise<void>;
  restoreSession: () => Promise<void>;
  /** Applies a newer profile; when the account just became linked, loads the records that needed the link. */
  refreshAccount: (latest: Beneficiary) => Promise<void>;
  /**
   * Office system, before the link: the registration request (null when none was sent, undefined while unknown).
   * With the profile it tells "not sent", "under review", "returned" and "account recovery" apart.
   */
  linkRequest: RegistrationStatus | null | undefined;
  /** The last attempt to read the profile or registration request failed. */
  accountStatusError: boolean;
  /** Reads the profile and the registration request again (on focus, resume, or Retry). */
  refreshAccountStatus: () => Promise<void>;
  /** Pull to refresh: reads the profile again, then every record it has (schedule, wallet, notices, documents). */
  refreshAll: (afterDecision?: boolean) => Promise<void>;
  /** Why the last read of the account's records failed (rate limit, connection, timeout, server), for the notice. */
  recordsFailure: ApiRequestError | null;
  /** The office could not be reached at start-up: the last confirmed status for this account is shown instead. */
  usingSavedRecords: boolean;
  /** Why the session could not be checked at start-up when nothing confirmed was saved on this phone. */
  authFailure: ApiRequestError | null;
  /** True while the office system sends this account live updates (Socket.IO); screens then stop asking on a timer. */
  liveUpdates: boolean;
  setLiveUpdates: (live: boolean) => void;
  name: string;
  setName: (value: string) => void;
  registration: RegistrationInfo;
  setRegistration: (value: Partial<RegistrationInfo>) => void;
  faceEnrolled: boolean;
  consentGiven: boolean;
  biometrics: BiometricOverview | null;
  biometricsLoading: boolean;
  biometricsError: boolean;
  biometricsSaving: boolean;
  refreshBiometrics: () => Promise<void>;
  giveConsent: (input: BiometricConsentInput) => Promise<boolean>;
  withdrawConsent: (consentId: string) => Promise<boolean>;
  notifications: BeneficiaryNotification[];
  notificationsLoading: boolean;
  notificationsError: boolean;
  refreshNotifications: () => Promise<void>;
  markRead: (id: string) => Promise<boolean>;
  reset: () => Promise<void>;
  t: (english: string, bisaya: string) => string;
};
const Context = createContext<DemoState | null>(null);
export function DemoProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguage] = useState<Language>('en');
  // One translate function per language: screens list it in hook dependencies, so a new one on every render would
  // rerun their loads in a loop.
  const t = useCallback((en: string, bs: string) => (language === 'en' ? en : bs), [language]);
  const [phone, setPhone] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [sessionExpiresAt, setSessionExpiresAt] = useState<string>();
  const [beneficiary, setBeneficiary] = useState<Beneficiary | null>(null);
  const [overview, setOverview] = useState<BeneficiaryOverview | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState(false);
  const [wallet, setWallet] = useState<WalletOverview | null>(null);
  const [walletLoading, setWalletLoading] = useState(false);
  const [walletError, setWalletError] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState(false);
  const [name, setName] = useState('Maria Santos');
  const [registration, setRegistrationState] =
    useState<RegistrationInfo>(emptyRegistration);
  const [biometrics, setBiometrics] = useState<BiometricOverview | null>(null);
  const [biometricsLoading, setBiometricsLoading] = useState(false);
  const [biometricsError, setBiometricsError] = useState(false);
  const [biometricsSaving, setBiometricsSaving] = useState(false);
  const biometricRequest = useRef(0);
  const biometricWrite = useRef<number | null>(null);
  const consentGiven = biometrics?.consent?.status === 'active';
  const faceEnrolled = consentGiven && biometrics?.profile?.status === 'enrolled'
    && !biometrics.profile.simulated && biometrics.profile.processorCompatible;
  const [notifications, setNotifications] = useState<BeneficiaryNotification[]>([]);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [notificationsError, setNotificationsError] = useState(false);
  const sessionVersion = useRef(0);
  const renderedSessionVersion = sessionVersion.current;
  const [documents, setDocuments] = useState<BeneficiaryDocument[] | null>(null);
  const [documentsLoading, setDocumentsLoading] = useState(false);
  const [documentsError, setDocumentsError] = useState(false);
  const [liveUpdates, setLiveUpdates] = useState(false);
  const [linkRequest, setLinkRequest] = useState<RegistrationStatus | null | undefined>(undefined);
  const [recordErrors, setRecordErrors] = useState<Partial<Record<RecordSource, ApiRequestError | null>>>({});
  const [usingSavedRecords, setUsingSavedRecords] = useState(false);
  const [authFailure, setAuthFailure] = useState<ApiRequestError | null>(null);
  // While true, the profile shown came from this phone's saved copy, not from the office; nothing is saved over it.
  const fromSavedRecords = useRef(false);
  const cacheId = useRef<string | undefined>(undefined);
  const currentProfile = useRef<Beneficiary | null>(null);
  const accountRefresh = useRef<{ version: number; all: boolean; repeat: boolean; done: Promise<void> } | null>(null);
  const failed = (source: RecordSource, error: unknown) => setRecordErrors((previous) => ({
    ...previous, [source]: error instanceof ApiRequestError ? error : null,
  }));
  const confirmed = (source: RecordSource) => setRecordErrors((previous) => {
    if (!(source in previous)) return previous;
    const next = { ...previous };
    delete next[source];
    return next;
  });
  const linkRequestCall = useRef(0);
  const documentRequest = useRef(0);
  const overviewRequest = useRef(0);
  const walletRequest = useRef(0);
  const notificationRequest = useRef(0);
  const reset = async (expired = false) => {
    sessionVersion.current += 1;
    if (expired) markSessionEnded();
    cacheId.current = undefined;
    currentProfile.current = null;
    setPhone('');
    setAccessToken('');
    setSessionExpiresAt(undefined);
    setBeneficiary(null);
    setOverview(null);
    setOverviewLoading(false);
    setOverviewError(false);
    setWallet(null);
    setWalletLoading(false);
    setWalletError(false);
    setAuthLoading(false);
    setAuthError(false);
    setName('Maria Santos');
    setRegistrationState(emptyRegistration);
    setBiometrics(null);
    setBiometricsLoading(false);
    setBiometricsError(false);
    setBiometricsSaving(false);
    setNotifications([]);
    setNotificationsLoading(false);
    setNotificationsError(false);
    setDocuments(null);
    setDocumentsLoading(false);
    setDocumentsError(false);
    setServerFeatures([]);
    setLinkRequest(undefined);
    setLiveUpdates(false);
    setRecordErrors({});
    setUsingSavedRecords(false);
    setAuthFailure(null);
    fromSavedRecords.current = false;
    configureOfficeChatStore({ load: async () => [], save: async () => {} });
    await Promise.all([clearConfirmedRecords(), clearStoredToken()]);
  };
  const applyBeneficiary = (beneficiary: Beneficiary, saved = false) => {
    // A profile from the office replaces the saved copy; the next records it confirms are saved again.
    fromSavedRecords.current = saved;
    setUsingSavedRecords(saved);
    if (!saved) confirmed('profile');
    currentProfile.current = beneficiary;
    setServerFeatures(beneficiary.serverFeatures);
    // Office chatbot conversations belong to the person signed in; another account on this phone starts empty.
    configureOfficeChatStore({
      load: () => loadOfficeChats<OfficeChat>(beneficiary.contactNumber),
      save: (chats) => saveOfficeChats(beneficiary.contactNumber, chats),
    });
    setBeneficiary(beneficiary);
    setPhone(beneficiary.contactNumber.replace(/^\+63/, ''));
    setName(
      [beneficiary.firstName, beneficiary.middleName, beneficiary.lastName]
        .filter(Boolean)
        .join(' '),
    );
  };
  // Ignore responses from sessions that were logged out or replaced.
  const saveProfile = async (input: ProfileUpdate) => {
    const version = renderedSessionVersion;
    if (!accessToken || version !== sessionVersion.current) return null;
    try {
      const updated = await updateProfile(accessToken, input);
      if (version !== sessionVersion.current) return null;
      applyBeneficiary(updated);
      return updated;
    } catch (error) {
      if (version !== sessionVersion.current) return null;
      if (error instanceof ApiRequestError && error.status === 401) {
        await reset(true);
        return null;
      }
      throw error;
    }
  };
  const loadOverview = async (token: string, version: number) => {
    if (!token || version !== sessionVersion.current) return;
    const request = ++overviewRequest.current;
    setOverviewLoading(true);
    setOverviewError(false);
    try {
      const nextOverview = await getBeneficiaryOverview(token);
      if (version === sessionVersion.current && request === overviewRequest.current) {
        setOverview(nextOverview);
        confirmed('overview');
      }
    } catch (error) {
      if (version !== sessionVersion.current || request !== overviewRequest.current) return;
      if (error instanceof ApiRequestError && error.status === 401) {
        await reset(true);
      } else {
        setOverviewError(true);
        failed('overview', error);
      }
    } finally {
      if (version === sessionVersion.current && request === overviewRequest.current) setOverviewLoading(false);
    }
  };
  const loadWallet = async (token: string, version: number) => {
    if (!token || version !== sessionVersion.current) return;
    const request = ++walletRequest.current;
    setWalletLoading(true);
    setWalletError(false);
    try {
      const nextWallet = await getWalletOverview(token);
      if (version === sessionVersion.current && request === walletRequest.current) {
        setWallet(nextWallet);
        confirmed('wallet');
      }
    } catch (error) {
      if (version !== sessionVersion.current || request !== walletRequest.current) return;
      if (error instanceof ApiRequestError && error.status === 401) {
        await reset(true);
      } else {
        setWalletError(true);
        failed('wallet', error);
      }
    } finally {
      if (version === sessionVersion.current && request === walletRequest.current) setWalletLoading(false);
    }
  };
  const loadNotifications = async (token: string, version: number) => {
    if (!token || version !== sessionVersion.current) return;
    const request = ++notificationRequest.current;
    setNotificationsLoading(true);
    setNotificationsError(false);
    try {
      const nextNotifications = await getNotifications(token);
      if (version === sessionVersion.current && request === notificationRequest.current) {
        confirmed('notices');
        // A refresh started before a successful read must not make it unread again.
        setNotifications((previous) => {
          const readTimes = new Map(previous.map((notice) => [notice.id, notice.readAt]));
          return nextNotifications.map((notice) => ({ ...notice, readAt: notice.readAt ?? readTimes.get(notice.id) ?? null }));
        });
      }
    } catch (error) {
      if (version !== sessionVersion.current || request !== notificationRequest.current) return;
      if (error instanceof ApiRequestError && error.status === 401) await reset(true);
      else { setNotificationsError(true); failed('notices', error); }
    } finally {
      if (version === sessionVersion.current && request === notificationRequest.current) setNotificationsLoading(false);
    }
  };
  const markRead = async (id: string) => {
    const version = renderedSessionVersion;
    if (!accessToken || version !== sessionVersion.current) return false;
    try {
      const saved = await markNotificationRead(accessToken, id);
      if (version !== sessionVersion.current) return false;
      setNotifications((previous) => previous.map((notice) =>
        notice.id === saved.id ? { ...notice, readAt: saved.readAt } : notice,
      ));
      return true;
    } catch (error) {
      if (version === sessionVersion.current && error instanceof ApiRequestError && error.status === 401) {
        await reset(true);
      }
      return false;
    }
  };
  const loadDocuments = async (token: string, version: number) => {
    if (!token || version !== sessionVersion.current) return;
    const request = ++documentRequest.current;
    setDocumentsLoading(true);
    setDocumentsError(false);
    try {
      const next = await getDocuments(token);
      if (version === sessionVersion.current && request === documentRequest.current) {
        setDocuments(next);
        confirmed('documents');
      }
    } catch (error) {
      if (version !== sessionVersion.current || request !== documentRequest.current) return;
      if (error instanceof ApiRequestError && error.status === 401) await reset(true);
      else { setDocumentsError(true); failed('documents', error); }
    } finally {
      if (version === sessionVersion.current && request === documentRequest.current) setDocumentsLoading(false);
    }
  };
  const submitDocument = async (file: DocumentPickerAsset, docType: DocumentType, replacesDocumentId?: string, documentName?: string) => {
    const version = renderedSessionVersion;
    if (!accessToken || version !== sessionVersion.current) return null;
    try {
      const saved = await uploadDocument(accessToken, file, docType, replacesDocumentId, documentName);
      if (version !== sessionVersion.current) return null;
      setDocuments((previous) => [saved, ...(previous ?? []).filter((item) => item.id !== saved.id).map((item) =>
        item.id === saved.replacesDocumentId ? { ...item, status: 'superseded', canReplace: false } : item)]);
      // A newer list request prevents an older pre-upload response hiding the saved document.
      void loadDocuments(accessToken, version);
      return saved;
    } catch (error) {
      if (version !== sessionVersion.current) return null;
      if (error instanceof ApiRequestError && error.status === 401) {
        await reset(true);
        return null;
      }
      throw error;
    }
  };
  const loadBiometrics = async (token: string, version: number) => {
    if (!token || version !== sessionVersion.current || biometricWrite.current === version) return;
    const request = ++biometricRequest.current;
    setBiometricsLoading(true);
    setBiometricsError(false);
    try {
      const next = await getBiometrics(token);
      if (version === sessionVersion.current && request === biometricRequest.current) {
        setBiometrics(next);
        confirmed('face');
      }
    } catch (error) {
      if (version !== sessionVersion.current || request !== biometricRequest.current) return;
      if (error instanceof ApiRequestError && error.status === 401) await reset(true);
      else { setBiometricsError(true); failed('face', error); }
    } finally {
      if (version === sessionVersion.current && request === biometricRequest.current) setBiometricsLoading(false);
    }
  };
  const saveConsent = async (save: () => Promise<BiometricOverview>) => {
    const version = renderedSessionVersion;
    if (!accessToken || version !== sessionVersion.current || biometricWrite.current === version) return false;
    biometricWrite.current = version;
    ++biometricRequest.current; // An earlier read must not restore consent after withdrawal.
    setBiometricsLoading(false);
    setBiometricsSaving(true);
    try {
      const next = await save();
      if (version !== sessionVersion.current) return false;
      setBiometrics(next);
      confirmed('face');
      setBiometricsError(false);
      return true;
    } catch (error) {
      if (version !== sessionVersion.current) return false;
      if (error instanceof ApiRequestError && error.status === 401) { await reset(true); return false; }
      throw error;
    } finally {
      if (biometricWrite.current === version) biometricWrite.current = null;
      if (version === sessionVersion.current) setBiometricsSaving(false);
    }
  };
  // Schedule, wallet, notices and consent exist only once the account is linked to a beneficiary record
  // (always on the standalone backend). Before that the shared staff backend answers them with LINK_REQUIRED.
  // The registration request decides what an account the office has not linked yet sees. Linked accounts need none.
  const loadLinkRequest = async (token: string, version: number, account: Beneficiary) => {
    if (version !== sessionVersion.current) return;
    const call = ++linkRequestCall.current;
    if (!IS_SHARED_BACKEND || isLinked(account)) {
      setLinkRequest(null);
      confirmed('registration');
      return;
    }
    try {
      const intakes = await getIntakes(token);
      if (version !== sessionVersion.current || call !== linkRequestCall.current) return;
      const registration = intakes.find((item) => item.kind === 'REGISTRATION');
      setLinkRequest(registration ? { kind: registration.kind, status: registration.status, correction: registration.correction } : null);
      confirmed('registration');
    } catch (error) {
      if (version !== sessionVersion.current || call !== linkRequestCall.current) return;
      if (error instanceof ApiRequestError && error.status === 401) await reset(true);
      else failed('registration', error);
    }
  };
  const loadLinkedRecords = async (token: string, version: number, account: Beneficiary) => {
    if (!isLinked(account)) return;
    await Promise.all([loadOverview(token, version), loadWallet(token, version), loadNotifications(token, version),
      loadBiometrics(token, version), loadDocuments(token, version)]);
  };
  const restoreSession = async () => {
    const version = ++sessionVersion.current;
    setAuthLoading(true);
    setAuthError(false);
    setAuthFailure(null);
    let session: Awaited<ReturnType<typeof getStoredSession>> = null;
    try {
      session = await getStoredSession();
      if (version !== sessionVersion.current) return;
      if (!session) {
        await reset();
        return;
      }
      const { token } = session;
      const beneficiary = await getCurrentBeneficiary(token);
      if (version !== sessionVersion.current) return;
      const owner = session.cacheId ?? await storeToken(token);
      const saved = await loadConfirmedRecords(owner);
      if (version !== sessionVersion.current) return;
      cacheId.current = owner;
      setAccessToken(token);
      setSessionExpiresAt(beneficiary.sessionExpiresAt);
      applyBeneficiary(beneficiary);
      if (saved?.beneficiary.id === beneficiary.id && saved.beneficiary.linkStatus === beneficiary.linkStatus) {
        setOverview(saved.overview);
        setBiometrics(saved.biometrics);
        setWallet(saved.wallet ?? null);
        setDocuments(saved.documents ?? null);
        setLinkRequest(saved.linkRequest);
      }
      await Promise.all([loadLinkedRecords(token, version, beneficiary), loadLinkRequest(token, version, beneficiary)]);
    } catch (error) {
      if (version !== sessionVersion.current) return;
      if (error instanceof ApiRequestError && error.status === 401) {
        await reset(true);
      } else {
        const saved = session?.cacheId ? await loadConfirmedRecords(session.cacheId) : null;
        if (version !== sessionVersion.current) return;
        if (session && saved) {
          setAccessToken(session.token);
          setSessionExpiresAt(saved.beneficiary.sessionExpiresAt);
          cacheId.current = saved.cacheId;
          applyBeneficiary(saved.beneficiary, true);
          setOverview(saved.overview);
          setBiometrics(saved.biometrics);
          setWallet(saved.wallet ?? null);
          setDocuments(saved.documents ?? null);
          setLinkRequest(saved.linkRequest);
          failed('profile', error);
        } else {
          setAuthFailure(error instanceof ApiRequestError ? error : null);
          setAuthError(true);
        }
      }
    } finally {
      if (version === sessionVersion.current) setAuthLoading(false);
    }
  };
  // Saves what the office confirmed for this session, so a later start-up without a connection can show it.
  useEffect(() => {
    if (!accessToken || !beneficiary || !cacheId.current || fromSavedRecords.current) return;
    void saveConfirmedRecords({ cacheId: cacheId.current, beneficiary, overview, biometrics, wallet, documents, linkRequest });
  }, [accessToken, beneficiary, overview, biometrics, wallet, documents, linkRequest]);
  useEffect(() => {
    void restoreSession();
    return () => { sessionVersion.current += 1; };
  }, []);
  const startSession = async (token: string, beneficiary: Beneficiary) => {
    clearSessionEnded();
    void markReturningDevice();
    const version = ++sessionVersion.current;
    cacheId.current = undefined;
    setBiometrics(null);
    setBiometricsLoading(false);
    setBiometricsError(false);
    setBiometricsSaving(false);
    setOverview(null);
    setOverviewLoading(false);
    setOverviewError(false);
    setWallet(null);
    setWalletLoading(false);
    setWalletError(false);
    setNotifications([]);
    setNotificationsLoading(false);
    setNotificationsError(false);
    setDocuments(null);
    setDocumentsLoading(false);
    setDocumentsError(false);
    const owner = await storeToken(token);
    if (version !== sessionVersion.current) return;
    cacheId.current = owner;
    setRecordErrors({});
    setAccessToken(token);
    setSessionExpiresAt(beneficiary.sessionExpiresAt);
    setAuthLoading(false);
    setAuthError(false);
    applyBeneficiary(beneficiary);
    setLinkRequest(undefined);
    await refreshRecords(token, version, true);
  };
  useEffect(() => {
    const deadline = Date.parse(sessionExpiresAt ?? '');
    if (!accessToken || !Number.isFinite(deadline)) return;
    const version = sessionVersion.current;
    const timer = setTimeout(() => {
      if (version === sessionVersion.current) void reset(true);
    }, Math.max(0, deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [accessToken, sessionExpiresAt]);
  const refreshAccount = async (latest: Beneficiary) => {
    const version = renderedSessionVersion;
    if (!accessToken || version !== sessionVersion.current) return;
    const before = currentProfile.current;
    const newLink = isLinked(latest) && (!isLinked(before) || before?.id !== latest.id);
    applyBeneficiary(latest);
    await Promise.all([loadLinkRequest(accessToken, version, latest), newLink && loadLinkedRecords(accessToken, version, latest)]);
  };
  const readRecords = async (token: string, version: number, all: boolean) => {
    const before = currentProfile.current;
    let latest = before;
    try {
      latest = await getCurrentBeneficiary(token);
      if (version !== sessionVersion.current) return;
      if (isLinked(before) && (!isLinked(latest) || before?.id !== latest.id)) {
        overviewRequest.current++;
        walletRequest.current++;
        biometricRequest.current++;
        notificationRequest.current++;
        documentRequest.current++;
        setOverview(null);
        setWallet(null);
        setBiometrics(null);
        setNotifications([]);
        setDocuments(null);
      }
      applyBeneficiary(latest);
      setSessionExpiresAt(latest.sessionExpiresAt ?? before?.sessionExpiresAt);
    } catch (error) {
      if (version !== sessionVersion.current) return;
      if (error instanceof ApiRequestError && error.status === 401) {
        await reset(true);
        return;
      }
      failed('profile', error);
      if (error instanceof ApiRequestError && error.status === 429) return;
    }
    if (!latest) return;
    const changed = isLinked(latest) && (!isLinked(before) || before?.id !== latest.id);
    await Promise.all([loadLinkRequest(token, version, latest), (all || changed) && loadLinkedRecords(token, version, latest)]);
  };
  const refreshRecords = (token: string, version: number, all: boolean, afterDecision = false) => {
    if (!token || version !== sessionVersion.current) return Promise.resolve();
    const active = accountRefresh.current;
    if (active?.version === version) {
      active.repeat ||= afterDecision || (all && !active.all);
      active.all ||= all;
      return active.done;
    }
    const run = { version, all, repeat: false, done: Promise.resolve() };
    accountRefresh.current = run;
    run.done = (async () => {
      do {
        run.repeat = false;
        await readRecords(token, version, run.all);
      } while (run.repeat && version === sessionVersion.current);
    })().finally(() => {
      if (accountRefresh.current === run) accountRefresh.current = null;
    });
    return run.done;
  };
  return (
    <Context.Provider
      value={{
        language,
        setLanguage,
        phone,
        setPhone,
        accessToken,
        beneficiary,
        saveProfile,
        saveBeneficiary: (value) => {
          if (accessToken && renderedSessionVersion === sessionVersion.current) applyBeneficiary(value);
        },
        saveChat: (messages) => {
          if (!accessToken || renderedSessionVersion !== sessionVersion.current) return;
          void Promise.resolve()
            .then(() => saveAssistantMessages(accessToken, messages))
            .catch(() => {});
        },
        documents,
        documentsLoading,
        documentsError,
        refreshDocuments: () => loadDocuments(accessToken, renderedSessionVersion),
        submitDocument,
        overview,
        overviewLoading,
        overviewError,
        refreshOverview: () => loadOverview(accessToken, renderedSessionVersion),
        wallet,
        walletLoading,
        walletError,
        refreshWallet: () => loadWallet(accessToken, renderedSessionVersion),
        authLoading,
        authError,
        startSession,
        restoreSession,
        refreshAccount,
        linkRequest,
        accountStatusError: 'profile' in recordErrors || 'registration' in recordErrors,
        refreshAccountStatus: () => refreshRecords(accessToken, renderedSessionVersion, false),
        refreshAll: (afterDecision) => refreshRecords(accessToken, renderedSessionVersion, true, afterDecision),
        recordsFailure: recordErrors.profile ?? Object.values(recordErrors).find((error) => error?.status === 429)
          ?? recordErrors.face ?? Object.values(recordErrors).find(Boolean) ?? null,
        usingSavedRecords,
        authFailure,
        liveUpdates,
        setLiveUpdates,
        name,
        setName,
        registration,
        setRegistration: (value) =>
          setRegistrationState((previous) => ({ ...previous, ...value })),
        faceEnrolled,
        consentGiven,
        biometrics,
        biometricsLoading,
        biometricsError,
        biometricsSaving,
        refreshBiometrics: () => loadBiometrics(accessToken, renderedSessionVersion),
        giveConsent: (input) => saveConsent(() => giveBiometricConsent(accessToken, input)),
        withdrawConsent: (id) => saveConsent(() => revokeBiometricConsent(accessToken, id)),
        notifications,
        notificationsLoading,
        notificationsError,
        refreshNotifications: () => loadNotifications(accessToken, renderedSessionVersion),
        markRead,
        reset: async () => { if (renderedSessionVersion === sessionVersion.current) await reset(); },
        t,
      }}
    >
      {children}
    </Context.Provider>
  );
}
export function useDemo() {
  const state = useContext(Context);
  if (!state) throw new Error('DemoProvider is required');
  return state;
}

/** Where the signed-in account stands with the barangay office; every screen reads the same answer. */
export function useAccountStatus() {
  const { beneficiary, linkRequest, accountStatusError } = useDemo();
  return accountStatus({ shared: IS_SHARED_BACKEND, beneficiary, linkRequest, statusError: accountStatusError });
}

export const peso = (amount: number) =>
  `₱${amount.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const signedPeso = (amount: number) => `${amount > 0 ? '+' : amount < 0 ? '−' : ''}${peso(Math.abs(amount))}`;
