import React from 'react';
import { Button, flow, Notice } from './components';
import type { Intake } from './api';
import type { Translate } from './format';

// The shared API currently represents a staff recovery referral as a correction
// with one of these fixed messages, rather than a separate status.
export function isOfficeRecoveryNote(note: string | null | undefined) {
  return note === 'Contact the barangay office for account recovery.'
    || note === 'Contact the barangay office for assisted account recovery using your existing record.';
}

export function isRegistrationRecovery(intake: Intake | null | undefined) {
  return intake?.kind === 'REGISTRATION' && intake.status === 'CORRECTION'
    && !intake.correction?.targets?.length && isOfficeRecoveryNote(intake.correction?.note);
}

export function RegistrationRecovery({ t }: { t: Translate }) {
  return (
    <>
      <Notice tone="warning">
        {t(
          'Your beneficiary record is already linked to a mobile account. Log in with the number you used for that account. If you no longer have that number, ask your barangay office to help recover the account.',
          'Naka-link na ang imong rekord sa usa ka mobile account. Log in gamit ang numero nga imong gigamit sa maong account. Kung wala na nimo kana nga numero, pangayo og tabang sa barangay office aron mabawi ang account.',
        )}
      </Notice>
      <Button onPress={() => flow('login')}>{t('Log in to my existing account', 'Log in sa akong daang account')}</Button>
    </>
  );
}
