import React, { useState } from 'react';
import { View } from 'react-native';
import { Button, Notice, Txt } from './components';
import { isLinked } from './api';
import { recordsFailureText } from './errors';
import { useDemo } from './state';
import { colors as c } from './theme';

/**
 * Shown on Home, My Profile and Claim status when the account's records could not be updated. The screen keeps the
 * last status the office confirmed and says when that was; on a fresh install with no confirmed status it says the
 * status is unavailable. One Try again reads everything again.
 */
export function RecordsNotice() {
  const { beneficiary, overviewError, walletError, biometricsError, documentsError, notificationsError, accountStatusError,
    usingSavedRecords, recordsFailure, overview, biometrics, wallet, documents, linkRequest, refreshAll, t } = useDemo();
  const [retrying, setRetrying] = useState(false);
  const linked = isLinked(beneficiary);
  const failing = usingSavedRecords || accountStatusError || (linked && (overviewError || walletError || biometricsError || documentsError || notificationsError));
  if (!beneficiary || !failing) return null;
  const confirmed = linked ? !!(overview || biometrics || wallet || documents) : linkRequest !== undefined;
  return (
    <View style={{ gap: 8 }}>
      <Notice tone="warning">
        <Txt variant="label" style={{ color: c.amber }}>{t('Couldn’t update your records', 'Wala ma-update ang imong mga rekord')}</Txt>
        {'\n'}{recordsFailureText(recordsFailure, t)}{' '}
        {confirmed
          ? t('Showing the last confirmed records available on this phone.', 'Gipakita ang katapusang nakumpirma nga mga rekord niini nga phone.')
          : t('Some record statuses are unavailable until they load.', 'Dili makita ang kahimtang sa pipila ka rekord hangtod ma-load kini.')}
      </Notice>
      <Button variant="outline" loading={retrying} onPress={() => {
        setRetrying(true);
        void refreshAll().finally(() => setRetrying(false));
      }}>{t('Try again', 'Sulayi pag-usab')}</Button>
    </View>
  );
}
