import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Inter_700Bold } from '@expo-google-fonts/inter/700Bold';
import { View, Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { DemoProvider, useDemo } from '../src/state';
import { recordsFailureText } from '../src/errors';
import { colors } from '../src/theme';
import { Button, Notice, Page, ScreenIntro, useReducedMotion } from '../src/components';
import { PushBridge } from '../src/push-bridge';
import { RealtimeBridge } from '../src/realtime';
import { IdleLogout, noteActivity } from '../src/idle-logout';
import { BrandSplash } from '../src/brand-splash';
import { UpdateBanner } from '../src/updates';
import { useState } from 'react';

export default function RootLayout() {
  const [loaded, error] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });
  return (
    <SafeAreaProvider>
      <DemoProvider>
        <RootNavigator fontsReady={loaded || !!error} />
      </DemoProvider>
    </SafeAreaProvider>
  );
}

function RootNavigator({ fontsReady }: { fontsReady: boolean }) {
  const { authError, authLoading } = useDemo();
  // Mounted above the loading screen so an alert that launched the app waits for navigation.
  return (
    <>
      <PushBridge navigationReady={fontsReady && !authLoading && !authError} />
      <RealtimeBridge />
      <RootContent fontsReady={fontsReady} />
      <IdleLogout />
    </>
  );
}

function RootContent({ fontsReady }: { fontsReady: boolean }) {
  const { accessToken, authError, authFailure, authLoading, restoreSession, t } = useDemo();
  const reducedMotion = useReducedMotion();
  const [splashHidden, setSplashHidden] = useState(false);
  const ready = fontsReady && !authLoading;
  const splash = splashHidden ? null : (
    <BrandSplash fontsReady={fontsReady} appReady={ready} onHidden={() => setSplashHidden(true)} />
  );
  // One tree for both states, so the splash keeps its animation while the app mounts underneath it.
  return (
    // Every touch counts as use for the inactivity logout; the touch itself still goes to the screen.
    <View style={[s.outer, !ready && s.loading]} onStartShouldSetResponderCapture={() => { noteActivity(); return false; }}>
      {ready && <View style={s.app}>
        <StatusBar style="dark" />
        {authError ? (
          <Page header={false} contentStyle={s.sessionError}>
            <ScreenIntro
              iconName="alert"
              tone="amber"
              title={t('Couldn’t update your records', 'Wala ma-update ang imong mga rekord')}
            />
            <Notice tone="error">
              {recordsFailureText(authFailure, t)}{' '}
              {t('Your status is unavailable until your records load.', 'Dili makita ang imong kahimtang hangtod ma-load ang imong mga rekord.')}
            </Notice>
            <Button onPress={() => void restoreSession()}>
              {t('Try again', 'Sulayi pag-usab')}
            </Button>
          </Page>
        ) : (
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: colors.surface },
                // Smooth native slide between screens; disabled when the system asks for reduced motion.
                animation: reducedMotion ? 'none' : 'slide_from_right',
              }}
            >
              <Stack.Screen name="index" />
              <Stack.Screen name="flow/[step]" />
              <Stack.Protected guard={!!accessToken}>
                <Stack.Screen name="(tabs)" />
              </Stack.Protected>
              <Stack.Screen name="[page]" />
            </Stack>
        )}
        <UpdateBanner />
      </View>}
      {splash}
    </View>
  );
}
const s = StyleSheet.create({
  loading: { flex: 1, backgroundColor: colors.primary },
  outer: {
    flex: 1,
    alignItems: 'center',
    backgroundColor: Platform.OS === 'web' ? '#E4EAF3' : colors.surface,
  },
  app: { flex: 1, width: '100%', maxWidth: Platform.OS === 'web' ? 430 : undefined },
  sessionError: { justifyContent: 'center', alignItems: 'stretch', gap: 20 },
});
