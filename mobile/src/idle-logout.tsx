import React, { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { router } from 'expo-router';
import { Clock3 } from 'lucide-react-native';
import { logout, markIdleSignOut, uploadInProgress } from './api';
import { ConfirmationModal } from './components';
import { useDemo } from './state';

// For the security of a shared or lost phone: after 19 minutes without a tap or scroll the app asks whether the person
// is still using it, and after 20 minutes it logs out (also on the server). Reading a long page or waiting in line is
// not cut short. Time in the background counts too. An upload in progress (a selfie or document the office is still
// checking) and the open QR claim pass count as use, so a slow face check or a pickup line never logs the person out.
export const IDLE_WARNING_MS = 19 * 60_000;
export const IDLE_LOGOUT_MS = 20 * 60_000;

let lastActivity = Date.now();
/** Any touch on the app (the root view captures it) counts as use. */
export function noteActivity() {
  lastActivity = Date.now();
}
// Screens that are in use without touches, such as the QR claim pass shown to staff at the venue.
let holds = 0;
/** While a screen using this is open, the inactivity timer waits; it starts again when the screen closes. */
export function useIdleHold(active = true) {
  useEffect(() => {
    if (!active) return;
    holds += 1;
    noteActivity();
    return () => { holds -= 1; noteActivity(); };
  }, [active]);
}
export const idleHeld = () => holds > 0;
/** What to do after `idleMs` without use: nothing, ask, or log out. */
export function idleStep(idleMs: number): 'active' | 'warn' | 'logout' {
  return idleMs >= IDLE_LOGOUT_MS ? 'logout' : idleMs >= IDLE_WARNING_MS ? 'warn' : 'active';
}

export function IdleLogout() {
  const { accessToken, reset, t } = useDemo();
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [leaving, setLeaving] = useState(false);
  const session = useRef({ accessToken, reset });
  session.current = { accessToken, reset };
  const signingOut = useRef(false);

  const signOut = async (idle: boolean) => {
    if (signingOut.current) return;
    signingOut.current = true;
    setLeaving(true);
    const { accessToken: token, reset: clear } = session.current;
    if (idle) markIdleSignOut();
    // The server session ends too; offline, the phone still forgets it.
    if (token) await logout(token).catch(() => {});
    setSecondsLeft(null);
    await clear();
    router.replace('/');
    setLeaving(false);
    signingOut.current = false;
  };
  const signOutRef = useRef(signOut);
  signOutRef.current = signOut;

  useEffect(() => {
    if (!accessToken) { setSecondsLeft(null); return; }
    noteActivity();
    const check = () => {
      if (signingOut.current) return;
      if (uploadInProgress() || idleHeld()) noteActivity();
      const idle = Date.now() - lastActivity;
      const step = idleStep(idle);
      if (step === 'logout') void signOutRef.current(true);
      else setSecondsLeft(step === 'warn' ? Math.ceil((IDLE_LOGOUT_MS - idle) / 1000) : null);
    };
    const timer = setInterval(check, 1000);
    // Coming back from the background reads the real time away at once.
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') check(); });
    return () => { clearInterval(timer); subscription.remove(); };
  }, [accessToken]);

  if (!accessToken) return null;
  return (
    <ConfirmationModal
      visible={secondsLeft !== null}
      icon={Clock3}
      title={t('Are you still using the app?', 'Gigamit pa ba nimo ang app?')}
      message={t(`For your security, you will be logged out in ${secondsLeft ?? 0} seconds if there is no activity.`,
        `Para sa imong seguridad, ma-log out ka sulod sa ${secondsLeft ?? 0} ka segundo kung walay paggamit.`)}
      confirmLabel={t('Continue', 'Padayon')}
      cancelLabel={t('Log out', 'Log out')}
      loading={leaving}
      onConfirm={() => { noteActivity(); setSecondsLeft(null); }}
      onCancel={() => void signOut(false)}
    />
  );
}
