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
  return {
    wallet: claim || schedule || type === 'TRANSFER_RECEIVED_SIMULATED',
    overview: claim || schedule || type.startsWith('ENROLLMENT_'),
    notifications: true,
  };
}

export function RealtimeBridge() {
  const { accessToken, beneficiary, refreshWallet, refreshOverview, refreshNotifications, setLiveUpdates } = useDemo();
  const refresh = useRef({ refreshWallet, refreshOverview, refreshNotifications, setLiveUpdates });
  refresh.current = { refreshWallet, refreshOverview, refreshNotifications, setLiveUpdates };
  const setConnected = (live: boolean) => refresh.current.setLiveUpdates(live);
  const linked = isLinked(beneficiary);
  const available = !!REALTIME_URL && !!accessToken && hasServerFeature('realtime');
  useEffect(() => {
    if (!available) return;
    let socket: Socket | null = null;
    const start = () => {
      if (socket) return;
      // WebSocket only: the polling transport would need cookies and CORS that a phone app does not use.
      socket = io(REALTIME_URL, { transports: ['websocket'], auth: { token: accessToken }, reconnectionDelayMax: 30_000, timeout: 15_000 });
      socket.on('connect', () => {
        setConnected(true);
        // Socket.IO can reconnect after the office committed a change while the phone was offline.
        if (rateLimitWait() > 0) return;
        if (linked) {
          void refresh.current.refreshWallet();
          void refresh.current.refreshOverview();
        }
        void refresh.current.refreshNotifications();
      });
      socket.on('disconnect', () => setConnected(false));
      socket.on('connect_error', () => setConnected(false));
      socket.on('beneficiary.updated', (envelope: { data?: BeneficiaryUpdate }) => {
        const update = envelope?.data;
        if (!update?.type) return;
        notePickupUpdate(update.type);
        const records = recordsForUpdate(update.type);
        if (records.wallet) void refresh.current.refreshWallet();
        if (records.overview) void refresh.current.refreshOverview();
        if (records.notifications) void refresh.current.refreshNotifications();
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
  return null;
}
