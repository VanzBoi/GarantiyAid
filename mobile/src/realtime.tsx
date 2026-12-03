import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { io, type Socket } from 'socket.io-client';
import { hasServerFeature, isLinked, rateLimitWait, REALTIME_URL } from './api';
import { useDemo } from './state';

// Live updates from the office system: when staff verify a claim, release assistance, credit the wallet, publish a
// schedule or decide on an enrollment, the server tells this account's open app at once and the app reads the
// changed records again. The update carries only the kind of change, never the records themselves. Without a
// connection (offline, older server, app in the background) the app falls back to reading on focus and pull to refresh.

export type BeneficiaryUpdate = {
  type: string;
  notificationId: string | null;
  claimId: string | null;
  distributionId: string | null;
  scheduleId: string | null;
};

// Whether this server sends the pickup steps live: cash authorization, handover, and pickup moves or cancellations.
// Servers with them say so with the "pickup_updates" feature; the first such update received also proves it.
let pickupUpdatesSeen = false;
const PICKUP_UPDATE = /^(CASH_PICKUP_|PICKUP_)/;
export function livePickupUpdates() {
  return pickupUpdatesSeen || (hasServerFeature('pickup_updates') && hasServerFeature('realtime'));
}
export function notePickupUpdate(type: string) {
  if (PICKUP_UPDATE.test(type)) pickupUpdatesSeen = true;
}

/** Which records each kind of update changes. */
export function recordsForUpdate(type: string) {
  const claim = ['CLAIM_VERIFIED', 'ASSISTANCE_RELEASED', 'BENEFIT_CREDITED_SIMULATED', 'BENEFIT_REVERSED_SIMULATED', 'SIMULATED_PAYOUT_COMPLETED',
    'CASH_PICKUP_CREDITED', 'CASH_PICKUP_COMPLETED'].includes(type);
  // Pickups are listed in the assistance (wallet) reply, so a published, moved or cancelled pickup reads it again too.
  const schedule = type.startsWith('SCHEDULE_') || type.startsWith('PICKUP_');
  // A program renamed, paused or closed by staff changes the Program shown on My Assistance (and which pickups are open).
  const program = type.startsWith('PROGRAM_');
  const account = ['MOBILE_ACCOUNT_UPDATED', 'ACCOUNT_LINKED', 'REGISTRATION_RETURNED', 'IDENTITY_APPROVED', 'IDENTITY_RETURNED', 'BENEFICIARY_ACCESS_REMOVED'].includes(type);
  return {
    account,
    wallet: claim || schedule || program || type.startsWith('ENROLLMENT_') || type === 'TRANSFER_RECEIVED_SIMULATED',
    overview: claim || schedule || program || type.startsWith('ENROLLMENT_'),
    notifications: true,
  };
}

export function RealtimeBridge() {
  const { accessToken, beneficiary, refreshWallet, refreshOverview, refreshNotifications, refreshAccountStatus, refreshAll, setLiveUpdates, liveUpdates } = useDemo();
  const refresh = useRef({ refreshWallet, refreshOverview, refreshNotifications, refreshAccountStatus, refreshAll, setLiveUpdates });
  refresh.current = { refreshWallet, refreshOverview, refreshNotifications, refreshAccountStatus, refreshAll, setLiveUpdates };
  const setConnected = (live: boolean) => refresh.current.setLiveUpdates(live);
  const linked = isLinked(beneficiary);
  const available = !!REALTIME_URL && !!accessToken && hasServerFeature('realtime');
  useEffect(() => {
    if (!accessToken) return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh.current.refreshAll();
    });
    return () => subscription.remove();
  }, [accessToken]);
  useEffect(() => {
    if (!available) return;
    let socket: Socket | null = null;
    const start = () => {
      if (socket) return;
      // WebSocket only: the polling transport would need cookies and CORS that a phone app does not use.
      socket = io(REALTIME_URL, { transports: ['websocket'], auth: { token: accessToken }, reconnectionDelayMax: 30_000, timeout: 15_000 });
      let connectedBefore = false;
      socket.on('realtime.ready', (event: { linked?: boolean }) => {
        setConnected(true);
        if ((connectedBefore || event.linked !== linked) && rateLimitWait() === 0) void refresh.current.refreshAll();
        connectedBefore = true;
      });
      socket.on('disconnect', (reason) => {
        setConnected(false);
        if (reason === 'io server disconnect') void refresh.current.refreshAccountStatus();
      });
      socket.on('connect_error', (error) => {
        setConnected(false);
        const details = (error as Error & { data?: { code?: string } }).data;
        if (details?.code === 'SESSION_EXPIRED') void refresh.current.refreshAccountStatus();
      });
      socket.on('beneficiary.updated', (envelope: { data?: BeneficiaryUpdate }) => {
        const update = envelope?.data;
        if (!update?.type) return;
        notePickupUpdate(update.type);
        const records = recordsForUpdate(update.type);
        if (records.account) { void refresh.current.refreshAll(true); return; }
        if (records.wallet) void refresh.current.refreshWallet();
        if (records.overview) void refresh.current.refreshOverview();
        if (records.notifications && linked) void refresh.current.refreshNotifications();
      });
    };
    const stop = () => {
      socket?.removeAllListeners();
      socket?.disconnect();
      socket = null;
      setConnected(false);
    };
    // Connected only while the app is in front; coming back reads the records once, then follows live again.
    if (AppState.currentState === 'active') start();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') start();
      else stop();
    });
    return () => { subscription.remove(); stop(); };
    // A new link joins the beneficiary's room on the server, so the connection is opened again.
  }, [available, accessToken, linked]);

  // Waiting for the barangay link or the Admin's identity decision: the office sends these decisions live
  // (MOBILE_ACCOUNT_UPDATED); without the live connection the app checks the account once a minute while in front.
  const waiting = !!beneficiary && (!linked || beneficiary.identityStatus === 'MATCHED');
  const liveDecisions = liveUpdates;
  useEffect(() => {
    if (!accessToken || !waiting || liveDecisions) return;
    const timer = setInterval(() => {
      if (AppState.currentState === 'active' && rateLimitWait() === 0) void refresh.current.refreshAccountStatus();
    }, 60_000);
    return () => clearInterval(timer);
  }, [accessToken, waiting, liveDecisions]);
  return null;
}
