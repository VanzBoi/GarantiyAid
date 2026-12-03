import React from 'react';
import { TimedNotice } from './components';
import { clearSessionEnded, sessionEndedByServer, signedOutForInactivity } from './api';
import type { Translate } from './format';

/**
 * On the welcome and login screens after a sign-out: why it happened, once. When the app itself logged out after
 * 2 minutes without use, requests still on their way get "session ended" answers; only the inactivity reason is shown.
 * It disappears after 5 seconds and is not shown again.
 */
export function SignedOutNotice({ t }: { t: Translate }) {
  const reason = signedOutForInactivity() ? 'idle' : sessionEndedByServer() ? 'ended' : null;
  return (
    <TimedNotice when={reason} tone={reason === 'idle' ? 'info' : 'warning'} onHidden={clearSessionEnded}>
      {reason === 'idle'
        ? t('You were logged out after 2 minutes without activity, to keep your account safe. Log in again to continue.',
          'Na-log out ka human sa 2 ka minuto nga walay paggamit, aron luwas ang imong account. Log in pag-usab aron mopadayon.')
        : t('You were signed out because your session ended on the server. This happens when it expires, when you sign out on another phone, or when your beneficiary record moves to another mobile number. Log in again. If you did not expect this, contact your barangay office with a valid ID.',
          'Na-sign out ka kay natapos ang imong session sa server. Mahitabo kini kung na-expire, kung nag-sign out ka sa laing phone, o kung ang imong beneficiary record gibalhin sa laing mobile number. Log in pag-usab. Kung wala nimo kini gilauman, adto sa imong barangay office uban ang valid ID.')}
    </TimedNotice>
  );
}
