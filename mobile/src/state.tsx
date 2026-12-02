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
  type Intake,
  clearSessionEnded,
} from './api';
import type { DocumentPickerAsset } from 'expo-document-picker';
import { accountStatus } from './account-state';
import { clearStoredToken, getStoredToken, loadOfficeChats, saveOfficeChats, storeToken } from './session-storage';

type Language = 'en' | 'bs';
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
  linkRequest: Intake | null | undefined;
  /** The last attempt to read the account status (profile or registration request) failed; the status is unknown. */
  accountStatusError: boolean;
  /** Reads the profile and the registration request again (on focus, resume, or Retry). */
  refreshAccountStatus: () => Promise<void>;
  /** Pull to refresh: reads the profile again, then every record it has (schedule, wallet, notices, documents). */
  refreshAll: () => Promise<void>;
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
  const [linkRequest, setLinkRequest] = useState<Intake | null | undefined>(undefined);
  const [accountStatusError, setAccountStatusError] = useState(false);
  const linkRequestCall = useRef(0);
  const documentRequest = useRef(0);
  const overviewRequest = useRef(0);
  const walletRequest = useRef(0);
  const notificationRequest = useRef(0);
  const reset = async () => {
    sessionVersion.current += 1;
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
    setAccountStatusError(false);
    configureOfficeChatStore({ load: async () => [], save: async () => {} });
    await clearStoredToken();
  };
  const applyBeneficiary = (beneficiary: Beneficiary) => {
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
        await reset();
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
      if (version === sessionVersion.current && request === overviewRequest.current) setOverview(nextOverview);
    } catch (error) {
      if (version !== sessionVersion.current || request !== overviewRequest.current) return;
      if (error instanceof ApiRequestError && error.status === 401) {
        await reset();
      } else {
        setOverviewError(true);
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
      if (version === sessionVersion.current && request === walletRequest.current) setWallet(nextWallet);
    } catch (error) {
      if (version !== sessionVersion.current || request !== walletRequest.current) return;
      if (error instanceof ApiRequestError && error.status === 401) {
        await reset();
      } else {
        setWalletError(true);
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
        // A refresh started before a successful read must not make it unread again.
        setNotifications((previous) => {
          const readTimes = new Map(previous.map((notice) => [notice.id, notice.readAt]));
          return nextNotifications.map((notice) => ({ ...notice, readAt: notice.readAt ?? readTimes.get(notice.id) ?? null }));
        });
      }
    } catch (error) {
      if (version !== sessionVersion.current || request !== notificationRequest.current) return;
      if (error instanceof ApiRequestError && error.status === 401) await reset();
      else setNotificationsError(true);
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
        await reset();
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
      if (version === sessionVersion.current && request === documentRequest.current) setDocuments(next);
    } catch (error) {
      if (version !== sessionVersion.current || request !== documentRequest.current) return;
      if (error instanceof ApiRequestError && error.status === 401) await reset();
      else setDocumentsError(true);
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
        await reset();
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
      if (version === sessionVersion.current && request === biometricRequest.current) setBiometrics(next);
    } catch (error) {
      if (version !== sessionVersion.current || request !== biometricRequest.current) return;
      if (error instanceof ApiRequestError && error.status === 401) await reset();
      else setBiometricsError(true);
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
      setBiometricsError(false);
      return true;
    } catch (error) {
      if (version !== sessionVersion.current) return false;
      if (error instanceof ApiRequestError && error.status === 401) { await reset(); return false; }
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
    if (!IS_SHARED_BACKEND || isLinked(account)) {
      if (version === sessionVersion.current) setLinkRequest(null);
      return true;
    }
    const call = ++linkRequestCall.current;
    try {
      const intakes = await getIntakes(token);
      if (version !== sessionVersion.current || call !== linkRequestCall.current) return true;
      setLinkRequest(intakes.find((item) => item.kind === 'REGISTRATION') ?? null);
      return true;
    } catch {
      return false;
    }
  };
  const loadLinkedRecords = async (token: string, version: number, account: Beneficiary) => {
    if (!isLinked(account)) return;
    await Promise.all([loadOverview(token, version), loadWallet(token, version), loadNotifications(token, version), loadBiometrics(token, version)]);
  };
  const restoreSession = async () => {
    const version = ++sessionVersion.current;
    setAuthLoading(true);
    setAuthError(false);
    try {
      const token = await getStoredToken();
      if (version !== sessionVersion.current) return;
      if (!token) {
        await reset();
        return;
      }
      const beneficiary = await getCurrentBeneficiary(token);
      if (version !== sessionVersion.current) return;
      setAccessToken(token);
      setSessionExpiresAt(beneficiary.sessionExpiresAt);
      applyBeneficiary(beneficiary);
      setAccountStatusError(false);
      await Promise.all([loadLinkedRecords(token, version, beneficiary),
        loadLinkRequest(token, version, beneficiary).then((ok) => { if (version === sessionVersion.current && !ok) setAccountStatusError(true); })]);
    } catch (error) {
      if (version !== sessionVersion.current) return;
      if (error instanceof ApiRequestError && error.status === 401) {
        await reset();
      } else {
        setAuthError(true);
      }
    } finally {
      if (version === sessionVersion.current) setAuthLoading(false);
    }
  };
  useEffect(() => {
    void restoreSession();
    return () => { sessionVersion.current += 1; };
  }, []);
  const startSession = async (token: string, beneficiary: Beneficiary) => {
    clearSessionEnded();
    const version = ++sessionVersion.current;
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
    await storeToken(token);
    if (version !== sessionVersion.current) return;
    setAccessToken(token);
    setSessionExpiresAt(beneficiary.sessionExpiresAt);
    setAuthLoading(false);
    setAuthError(false);
    applyBeneficiary(beneficiary);
    setLinkRequest(undefined);
    setAccountStatusError(false);
    await Promise.all([loadLinkedRecords(token, version, beneficiary),
      loadLinkRequest(token, version, beneficiary).then((ok) => { if (version === sessionVersion.current && !ok) setAccountStatusError(true); })]);
  };
  useEffect(() => {
    const deadline = Date.parse(sessionExpiresAt ?? '');
    if (!accessToken || !Number.isFinite(deadline)) return;
    const version = sessionVersion.current;
    const timer = setTimeout(() => {
      if (version === sessionVersion.current) void reset();
    }, Math.max(0, deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [accessToken, sessionExpiresAt]);
  const refreshAccount = async (latest: Beneficiary) => {
    const version = renderedSessionVersion;
    if (!accessToken || version !== sessionVersion.current) return;
    const wasLinked = isLinked(beneficiary);
    applyBeneficiary(latest);
    setAccountStatusError(false);
    const requestRead = loadLinkRequest(accessToken, version, latest);
    if (!wasLinked && isLinked(latest)) await loadLinkedRecords(accessToken, version, latest);
    if (!(await requestRead) && version === sessionVersion.current) setAccountStatusError(true);
  };
  const refreshAccountStatus = async () => {
    const version = renderedSessionVersion;
    if (!accessToken || version !== sessionVersion.current) return;
    try {
      const latest = await getCurrentBeneficiary(accessToken);
      if (version !== sessionVersion.current) return;
      await refreshAccount(latest);
    } catch (error) {
      if (version !== sessionVersion.current) return;
      if (error instanceof ApiRequestError && error.status === 401) {
        await reset();
        return;
      }
      setAccountStatusError(true);
    }
  };
  const refreshAll = async () => {
    const version = renderedSessionVersion;
    if (!accessToken || version !== sessionVersion.current) return;
    let latest = beneficiary;
    let profileRead = true;
    try {
      latest = await getCurrentBeneficiary(accessToken);
      if (version !== sessionVersion.current) return;
      applyBeneficiary(latest);
    } catch (error) {
      if (version !== sessionVersion.current) return;
      if (error instanceof ApiRequestError && error.status === 401) {
        await reset();
        return;
      }
      // Offline or a server error: still try the records with the profile already shown.
      profileRead = false;
    }
    const requestRead = latest ? await loadLinkRequest(accessToken, version, latest) : false;
    if (version === sessionVersion.current) setAccountStatusError(!profileRead || !requestRead);
    await Promise.all([
      latest ? loadLinkedRecords(accessToken, version, latest) : Promise.resolve(),
      documents !== null ? loadDocuments(accessToken, version) : Promise.resolve(),
    ]);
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
        accountStatusError,
        refreshAccountStatus,
        refreshAll,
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
