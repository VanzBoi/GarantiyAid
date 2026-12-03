import type { Translate } from './format';

/**
 * What the code screen says under the code boxes. The code is texted from the office's phone gateway, which
 * can be slow or offline; once the first minute passes without a code, it says what the person can do.
 * A sign-up is saved on the server before the code is sent, so it never has to be filled in again.
 */
export function codeHelp(
  { purpose, resends, waiting }: { purpose: 'login' | 'register'; resends: number; waiting: boolean },
  t: Translate,
): { tone: 'info' | 'warning'; text: string } {
  if (waiting && resends === 0) {
    return { tone: 'info', text: t('Check your messages for the verification code.', 'Tan-awa ang imong messages alang sa verification code.') };
  }
  if (resends >= 2) {
    return {
      tone: 'warning',
      text: purpose === 'login'
        ? t(
          "Still no code? The office's SMS phone may be offline right now. Try again later, or tell your barangay office if it keeps happening.",
          'Wala gihapoy code? Basin offline karon ang SMS phone sa opisina. Sulayi pag-usab unya, o sultihi ang imong barangay office kon magbalik-balik.',
        )
        : t(
          "Still no code? The office's SMS phone may be offline right now. Your sign-up is saved: close the app, and later tap Log in with this number to get a new code. If it keeps happening, tell your barangay office.",
          'Wala gihapoy code? Basin offline karon ang SMS phone sa opisina. Natipig na ang imong pagparehistro: isira ang app, ug unya i-tap ang Log in gamit kini nga numero aron makakuha og bag-ong code. Kon magbalik-balik, sultihi ang imong barangay office.',
        ),
    };
  }
  return {
    tone: 'info',
    text: purpose === 'login'
      ? t(
        'No code yet? It can take a few minutes. Check that the number above is yours, then tap Resend code.',
        'Wala pay code? Mahimong molungtad og pipila ka minuto. Siguroa nga imo ang numero sa ibabaw, unya i-tap ang Ipadala pag-usab ang code.',
      )
      : t(
        'No code yet? It can take a few minutes. Check that the number above is yours, then tap Resend code. Your sign-up is already saved, so you will not need to fill it in again.',
        'Wala pay code? Mahimong molungtad og pipila ka minuto. Siguroa nga imo ang numero sa ibabaw, unya i-tap ang Ipadala pag-usab ang code. Natipig na ang imong pagparehistro, busa dili na nimo kinahanglan pun-on pag-usab.',
      ),
  };
}
