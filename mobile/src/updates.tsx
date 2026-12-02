import React, { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Updates from 'expo-updates';
import { RefreshCw } from 'lucide-react-native';
import { Txt } from './components';
import { useDemo } from './state';
import { colors as c, fonts, radius } from './theme';

/** Checks again when the app returns to the front, at most this often (the update service may rate-limit). */
const RESUME_CHECK_MS = 10 * 60_000;

/** What the installed app is running: the build's runtime and, when one was downloaded, the update's id and date. */
export function runningVersion() {
  return {
    enabled: Updates.isEnabled,
    runtime: Updates.runtimeVersion ?? null,
    channel: Updates.channel ?? null,
    updateId: Updates.updateId ? Updates.updateId.slice(0, 8) : null,
    createdAt: Updates.createdAt ?? null,
    embedded: Updates.isEmbeddedLaunch,
  };
}

/**
 * Over-the-air updates. The app downloads a new update at launch (expo-updates' default) and, here, also when it comes
 * back to the front. A downloaded update is offered as "Restart now" rather than applied by force, so nothing typed in
 * a form is lost; otherwise it applies the next time the app starts. Release builds only: Updates is disabled in
 * development and the calls below would reject.
 */
export function UpdateBanner() {
  const { t } = useDemo();
  const insets = useSafeAreaInsets();
  const [ready, setReady] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const lastCheck = useRef(0);
  useEffect(() => {
    if (!Updates.isEnabled) return;
    let active = true;
    const check = async () => {
      if (Date.now() - lastCheck.current < RESUME_CHECK_MS) return;
      lastCheck.current = Date.now();
      try {
        const result = await Updates.checkForUpdateAsync();
        if (!result.isAvailable) return;
        const fetched = await Updates.fetchUpdateAsync();
        if (active && fetched.isNew) setReady(true);
      } catch {
        // Offline or rate-limited: the next launch or return to the app checks again.
      }
    };
    void check();
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') void check(); });
    return () => { active = false; subscription.remove(); };
  }, []);
  if (!ready) return null;
  return (
    <View pointerEvents="box-none" style={[s.wrap, { top: insets.top + 8 }]}>
      <Pressable accessibilityRole="button" disabled={restarting}
        accessibilityLabel={t('An update is ready. Restart the app to use it.', 'Andam na ang update. I-restart ang app aron magamit kini.')}
        onPress={() => { setRestarting(true); void Updates.reloadAsync().catch(() => setRestarting(false)); }}
        style={({ pressed }) => [s.bar, pressed && { opacity: 0.85 }]}>
        <RefreshCw size={18} color={c.onPrimary} />
        <Txt variant="small" style={s.text}>
          {restarting ? t('Restarting…', 'Nag-restart…') : t('Update ready · Tap to restart', 'Andam ang update · I-tap aron i-restart')}
        </Txt>
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { position: 'absolute', left: 16, right: 16, alignItems: 'center', zIndex: 50 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: c.navy, borderRadius: radius.pill, paddingVertical: 10, paddingHorizontal: 16, minHeight: 44 },
  text: { color: c.onPrimary, fontFamily: fonts.semibold },
});
