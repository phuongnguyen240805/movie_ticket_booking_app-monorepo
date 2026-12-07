import { useEffect, useState } from 'react';
import { AppState, useColorScheme } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Appbar, MD3DarkTheme, MD3LightTheme, PaperProvider, Text } from 'react-native-paper';
import { StatusBar } from 'expo-status-bar';
import * as Network from 'expo-network';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { brand } from '@movie/design-tokens';
import type { CatalogSnapshot } from '@movie/domain';
import { createDependencies } from './dependencies';
import { CatalogScreen } from '../presentation/CatalogScreen';
import { useAuth } from '@clerk/expo';
import { AccountPanel } from './AccountPanel';

export function MovieApp() {
  const { userId } = useAuth();
  const [accountOpen, setAccountOpen] = useState(false);
  const systemDark = useColorScheme() === 'dark';
  const [darkOverride, setDarkOverride] = useState<boolean | null>(null);
  const dark = darkOverride ?? systemDark;
  const base = dark ? MD3DarkTheme : MD3LightTheme;
  const theme = { ...base, colors: { ...base.colors, primary: dark ? brand.darkPrimary : brand.primary } };
  const [services, setServices] = useState<Awaited<ReturnType<typeof createDependencies>> | null>(null);
  const [snapshot, setSnapshot] = useState<CatalogSnapshot>({ movies: [], refreshedAt: null });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let mounted = true;
    createDependencies().then(value => { if (mounted) setServices(value); })
      .catch(reason => { if (mounted) setError(String(reason.message)); });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (!services) return;
    let mounted = true;
    const refresh = async () => {
      if (mounted) setBusy(true);
      try {
        const next = await services.refreshMovies.execute();
        if (mounted) { setSnapshot(next); setError(''); }
      } catch {
        if (mounted) setError('Chưa cập nhật được. Bạn vẫn có thể xem dữ liệu đã lưu.');
      } finally { if (mounted) setBusy(false); }
    };
    services.getMovies.execute().then(cached => { if (mounted) setSnapshot(cached); })
      .catch(() => { if (mounted) setError('Không đọc được dữ liệu cục bộ.'); })
      .finally(() => { if (mounted) void refresh(); });
    const network = Network.addNetworkStateListener(state => {
      if (state.isConnected && state.isInternetReachable !== false) void refresh();
    });
    const lifecycle = AppState.addEventListener('change', state => { if (state === 'active') void refresh(); });
    return () => { mounted = false; network.remove(); lifecycle.remove(); };
  }, [services]);

  const refresh = async () => {
    if (!services) return;
    setBusy(true);
    try { setSnapshot(await services.refreshMovies.execute()); setError(''); }
    catch { setError('Chưa cập nhật được. Bạn vẫn có thể xem dữ liệu đã lưu.'); }
    finally { setBusy(false); }
  };

  return <SafeAreaProvider><PaperProvider theme={theme} settings={{ icon: props =>
    <MaterialCommunityIcons {...props} name={props.name as keyof typeof MaterialCommunityIcons.glyphMap} /> }}>
    <SafeAreaView edges={['bottom', 'left', 'right']} style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <Appbar.Header>
        <Appbar.Content title="Movie Booking" subtitle="Khám phá điện ảnh" />
        <Appbar.Action icon={accountOpen ? 'movie-open' : 'account'} accessibilityLabel={accountOpen ? 'Xem phim' : 'Tài khoản và đặt vé'} onPress={() => setAccountOpen(!accountOpen)} />
        <Appbar.Action icon={dark ? 'weather-sunny' : 'weather-night'} accessibilityLabel="Đổi giao diện sáng tối"
          onPress={() => setDarkOverride(!dark)} />
      </Appbar.Header>
      {accountOpen ? <AccountPanel key={userId ?? 'guest'} movies={snapshot.movies} /> : !services && error ? <Text accessibilityRole="alert" style={{ padding: 16 }}>{error}</Text> :
        <CatalogScreen snapshot={snapshot} busy={busy || !services} error={error} onRefresh={() => void refresh()} />}
    </SafeAreaView>
  </PaperProvider></SafeAreaProvider>;
}
