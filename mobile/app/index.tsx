import React, { useEffect, useState } from 'react';
import { Redirect } from 'expo-router';
import { Onboarding } from '../src/screens/entry';
import { LoginScreen } from '../src/screens/login';
import { isReturningDevice } from '../src/session-storage';
import { useDemo } from '../src/state';

/**
 * Signed in: home. Signed out: a phone that has signed in before opens on Log in, as most people opening the app are
 * returning beneficiaries; a new phone sees the welcome tour, where Log in is still the main button.
 */
export default function Index() {
  const { accessToken } = useDemo();
  const [returning, setReturning] = useState<boolean | null>(null);
  useEffect(() => {
    if (accessToken) return;
    let active = true;
    void isReturningDevice().then((value) => { if (active) setReturning(value); });
    return () => { active = false; };
  }, [accessToken]);
  if (accessToken) return <Redirect href="/(tabs)/home" />;
  if (returning === null) return null;
  return returning ? <LoginScreen root /> : <Onboarding />;
}
