import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, AppState, Easing, Image, Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { IconButton, MD3DarkTheme, MD3LightTheme, PaperProvider, Text, TextInput } from 'react-native-paper';
import { StatusBar } from 'expo-status-bar';
import * as Network from 'expo-network';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { brand } from '@movie/design-tokens';
import { genreNames, type CatalogSnapshot, type Movie } from '@movie/domain';
import { createApiClient } from '@movie/api-client';
import { createDependencies } from './dependencies';
import { CatalogScreen } from '../presentation/CatalogScreen';
import { AssistantScreen } from '../presentation/AssistantScreen';
import { useAuth } from '@clerk/expo';
import { AccountPanel } from './AccountPanel';
import { AdminConsoleScreen } from '../presentation/AdminConsoleScreen';

type Tab = 'explore' | 'favorites' | 'tickets' | 'assistant' | 'account' | 'admin';
type WebSection = 'home' | 'movies' | 'releases' | 'hub' | 'favorites';
const tabs: { key: Tab; label: string; icon: string }[] = [
  { key: 'explore', label: 'Khám phá', icon: 'movie-open' },
  { key: 'favorites', label: 'Yêu thích', icon: 'heart' },
  { key: 'tickets', label: 'Vé của tôi', icon: 'ticket-confirmation' },
  { key: 'assistant', label: 'Gợi ý', icon: 'creation' },
  { key: 'account', label: 'Tài khoản', icon: 'account' },
];
const webNav: { key: WebSection; label: string }[] = [
  { key: 'home', label: 'Trang chủ' }, { key: 'movies', label: 'Phim' }, { key: 'releases', label: 'Lịch chiếu' },
  { key: 'hub', label: 'MovieHub' }, { key: 'favorites', label: 'Yêu thích' },
];
const normalizeQuickSearch = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').toLocaleLowerCase();

export function MovieApp() {
  const { userId, isLoaded, getToken } = useAuth();
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;
  const [activeTab, setActiveTab] = useState<Tab>('explore');
  const [homeSection, setHomeSection] = useState<WebSection>('home');
  const [globalSearch, setGlobalSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [requestedMovieId, setRequestedMovieId] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminAccessMessage, setAdminAccessMessage] = useState('');
  const [paymentNotice, setPaymentNotice] = useState<'success' | 'cancelled' | null>(null);
  // Match the web app's dark cinema look on every device.
  const dark = true;
  const base = dark ? MD3DarkTheme : MD3LightTheme;
  const theme = useMemo(() => ({ ...base, colors: {
    ...base.colors,
    primary: dark ? '#ff385c' : brand.primary,
    secondary: dark ? '#ff385c' : brand.primary,
    background: dark ? '#08080a' : base.colors.background,
    surface: dark ? '#111827' : base.colors.surface,
    surfaceVariant: dark ? '#1f2937' : base.colors.surfaceVariant,
    secondaryContainer: dark ? '#3a1822' : base.colors.secondaryContainer,
    onSecondaryContainer: dark ? '#ffb1c0' : base.colors.onSecondaryContainer,
  } }), [base, dark]);
  const tabOpacity = useRef(new Animated.Value(1)).current;
  const tabOffset = useRef(new Animated.Value(0)).current;
  const [services, setServices] = useState<Awaited<ReturnType<typeof createDependencies>> | null>(null);
  const [snapshot, setSnapshot] = useState<CatalogSnapshot>({ movies: [], refreshedAt: null });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const apiUrl = process.env.EXPO_PUBLIC_API_URL;
  const api = useMemo(() => {
    const url = apiUrl;
    if (!url) return null;
    try { return createApiClient(url, { getToken: () => getTokenRef.current() }); } catch { return null; }
  }, [apiUrl]);
  const quickSearchResults = useMemo(() => {
    const terms = normalizeQuickSearch(globalSearch.trim()).split(/[^a-z0-9]+/).filter(term => term.length > 1);
    if (!terms.length) return [];
    return snapshot.movies.filter(movie => {
      const content = normalizeQuickSearch(`${movie.title} ${movie.overview || ''} ${genreNames(movie).join(' ')}`);
      return terms.every(term => content.includes(term));
    }).slice(0, 6);
  }, [snapshot.movies, globalSearch]);

  useEffect(() => {
    tabOpacity.setValue(0);
    tabOffset.setValue(8);
    Animated.parallel([
      Animated.timing(tabOpacity, { toValue: 1, duration: 190, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.timing(tabOffset, { toValue: 0, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
    ]).start();
  }, [activeTab, tabOpacity, tabOffset]);

  useEffect(() => {
    let active = true;
    let checking = false;
    let resolved = false;
    setIsAdmin(false);
    setAdminAccessMessage('');
    if (!isLoaded) return () => { active = false; };
    if (!userId || !api) return () => { active = false; };
    const checkAdmin = async () => {
      if (!active || checking || resolved) return;
      checking = true;
      try {
        const result = await api.isAdmin();
        if (!active) return;
        resolved = true;
        setIsAdmin(result.isAdmin);
        if (!result.isAdmin) setAdminAccessMessage('Tài khoản này chưa được cấp quyền admin.');
      } catch (reason) {
        if (active) setAdminAccessMessage(reason instanceof Error ? `Chưa xác minh được quyền admin; sẽ thử lại: ${reason.message}` : 'Chưa xác minh được quyền admin; sẽ thử lại.');
      } finally { checking = false; }
    };
    void checkAdmin();
    const poll = setInterval(() => { if (AppState.currentState === 'active') void checkAdmin(); }, 30_000);
    const lifecycle = AppState.addEventListener('change', state => { if (state === 'active') void checkAdmin(); });
    return () => { active = false; clearInterval(poll); lifecycle.remove(); };
  }, [api, isLoaded, userId]);

  useEffect(() => {
    const handleUrl = (value: string | null | undefined) => {
      if (!value) return;
      try {
        const url = new URL(value);
        if (!url.pathname.endsWith('/payment-return')) return;
        const status = url.searchParams.get('checkout');
        if (status !== 'success' && status !== 'cancelled') return;
        setPaymentNotice(status);
        setActiveTab('tickets');
      } catch { /* Ignore unrelated app links. */ }
    };
    void Linking.getInitialURL().then(handleUrl);
    const listener = Linking.addEventListener('url', event => handleUrl(event.url));
    return () => listener.remove();
  }, []);

  useEffect(() => {
    let mounted = true;
    createDependencies().then(value => { if (mounted) setServices(value); })
      .catch(reason => { if (mounted) setError(String(reason.message)); });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (!services) return;
    let mounted = true;
    let refreshing = false;
    const refresh = async (silent = false) => {
      if (refreshing || !mounted) return;
      refreshing = true;
      if (mounted && !silent) setBusy(true);
      try {
        const next = await services.refreshMovies.execute();
        if (mounted) { setSnapshot(next); setError(''); }
      } catch (reason) {
        if (mounted) setError(reason instanceof Error ? reason.message : 'Không tải được danh sách phim. Hãy kiểm tra địa chỉ API và mạng Wi‑Fi.');
      } finally { refreshing = false; if (mounted && !silent) setBusy(false); }
    };
    services.getMovies.execute().then(cached => { if (mounted) setSnapshot(cached); })
      .catch(() => { if (mounted) setError('Không đọc được danh sách phim đã lưu trên máy.'); })
      .finally(() => { if (mounted) void refresh(); });
    const network = Network.addNetworkStateListener(state => {
      if (state.isConnected && state.isInternetReachable !== false) void refresh();
    });
    const lifecycle = AppState.addEventListener('change', state => { if (state === 'active') void refresh(); });
    // The web catalog can change while this screen remains open. Refresh quietly
    // in the background so Expo Go does not keep showing an old snapshot.
    const poll = setInterval(() => {
      if (AppState.currentState === 'active') void refresh(true);
    }, 60_000);
    return () => { mounted = false; clearInterval(poll); network.remove(); lifecycle.remove(); };
  }, [services]);

  const refresh = async (silent = false) => {
    if (!services || (!silent && busy)) return;
    if (!silent) setBusy(true);
    setError('');
    try { setSnapshot(await services.refreshMovies.execute()); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Không cập nhật được. Hãy kiểm tra máy chủ và Wi‑Fi.'); }
    finally { if (!silent) setBusy(false); }
  };

  const selectWebSection = (section: WebSection) => {
    setSearchOpen(false);
    setHomeSection(section);
    if (section === 'favorites') setActiveTab('favorites');
    else setActiveTab('explore');
  };
  const selectTab = (tab: Tab) => {
    setSearchOpen(false);
    if (tab === 'explore') setHomeSection('home');
    if (tab === 'favorites') setHomeSection('favorites');
    setActiveTab(tab);
  };
  const openQuickResult = (movie: Movie) => {
    setRequestedMovieId(movie._id);
    setSearchOpen(false);
    setGlobalSearch('');
    setHomeSection('movies');
    setActiveTab('explore');
  };

  return <SafeAreaProvider><PaperProvider theme={theme} settings={{ icon: props =>
    <MaterialCommunityIcons {...props} name={props.name as keyof typeof MaterialCommunityIcons.glyphMap} /> }}>
    <SafeAreaView edges={['top', 'left', 'right']} style={[styles.safe, { backgroundColor: theme.colors.background }]}>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <View style={styles.header}>
        <Text style={styles.brand}>NETFLIX</Text>
        <View style={styles.headerActions}>
          <IconButton icon={searchOpen ? 'close' : 'magnify'} accessibilityLabel={searchOpen ? 'Đóng tìm kiếm' : 'Mở tìm kiếm nhanh'} onPress={() => setSearchOpen(value => !value)} size={26} style={styles.headerIcon} />
          <IconButton icon="account-circle-outline" accessibilityLabel="Tài khoản" onPress={() => selectTab('account')} size={26} style={styles.headerIcon} />
        </View>
      </View>
      {searchOpen ? <View style={styles.searchDropdown}>
        <TextInput autoFocus dense mode="outlined" accessibilityLabel="Tìm nhanh phim trên toàn ứng dụng" placeholder="Tìm phim..." value={globalSearch}
          onChangeText={setGlobalSearch} onSubmitEditing={() => selectWebSection('movies')} returnKeyType="search"
          left={<TextInput.Icon icon="magnify" />} right={globalSearch ? <TextInput.Icon icon="close" onPress={() => setGlobalSearch('')} /> : undefined}
          style={styles.quickSearch} outlineStyle={styles.searchOutline} />
        {globalSearch.trim() && quickSearchResults.length ? <ScrollView keyboardShouldPersistTaps="always" style={styles.searchResults}>
          {quickSearchResults.map(movie => <Pressable key={movie._id} onPress={() => openQuickResult(movie)} style={styles.searchResult}>
            {movie.poster_path ? <Image source={{ uri: `https://image.tmdb.org/t/p/w92${movie.poster_path}` }} style={styles.searchPoster} /> : null}
            <View style={styles.searchResultText}><Text numberOfLines={1} style={styles.searchTitle}>{movie.title}</Text><Text numberOfLines={1} style={styles.searchMeta}>{genreNames(movie).slice(0, 2).join(' · ')}</Text></View>
            <MaterialCommunityIcons name="arrow-top-left" size={18} color="#ff7187" />
          </Pressable>)}
        </ScrollView> : globalSearch.trim() ? <Text style={styles.noSearchResults}>Không tìm thấy phim phù hợp.</Text> : null}
      </View> : null}
      <View style={styles.webNavShell}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.webNav}>
          {webNav.map(item => {
            const active = activeTab === 'explore' ? homeSection === item.key : activeTab === 'favorites' && item.key === 'favorites';
            return <Pressable key={item.key} accessibilityRole="tab" accessibilityState={{ selected: active }} onPress={() => selectWebSection(item.key)} style={[styles.webNavItem, active && styles.webNavActive]}>
              <Text style={[styles.webNavText, active && styles.webNavTextActive]}>{item.label}</Text>
            </Pressable>;
          })}
        </ScrollView>
      </View>
      <Animated.View style={[styles.body, { opacity: tabOpacity, transform: [{ translateY: tabOffset }] }]}>
        {activeTab === 'explore' ? <CatalogScreen snapshot={snapshot} busy={busy || !services} error={error} api={api} userId={userId ?? null}
          requestedMovieId={requestedMovieId} onRequestedMovieHandled={() => setRequestedMovieId(null)} onRefresh={() => void refresh()} onSignIn={() => setActiveTab('account')}
          onPaymentReturn={status => { setPaymentNotice(status); setActiveTab('tickets'); }} homeSection={homeSection === 'favorites' ? 'home' : homeSection}
          globalSearch={globalSearch} onGlobalSearchChange={setGlobalSearch} onOpenReleases={() => selectWebSection('releases')} /> : null}
        {activeTab === 'assistant' ? <AssistantScreen movies={snapshot.movies} api={api} userId={userId ?? null}
          screeningCache={services?.screeningCache ?? null}
          assistantFeedback={services?.assistantFeedback ?? null}
          catalogRefreshedAt={snapshot.refreshedAt}
          onSignIn={() => setActiveTab('account')}
          onPaymentReturn={status => { setPaymentNotice(status); setActiveTab('tickets'); }} /> : null}
        {activeTab === 'favorites' || activeTab === 'tickets' || activeTab === 'account' ?
          <AccountPanel key={userId ?? 'guest'} movies={snapshot.movies} section={activeTab} paymentNotice={activeTab === 'tickets' ? paymentNotice : null}
            adminAccessMessage={activeTab === 'account' ? adminAccessMessage : ''}
            onPaymentReturn={status => { setPaymentNotice(status); setActiveTab('tickets'); }} /> : null}
        {activeTab === 'admin' && isAdmin ? <AdminConsoleScreen api={api} onShowsAdded={async () => {
          const updated = await services?.refreshMovies.execute(true);
          if (updated) setSnapshot(updated);
        }} /> : null}
      </Animated.View>
      <View style={[styles.nav, { borderColor: dark ? '#292930' : theme.colors.outlineVariant, backgroundColor: dark ? '#101014' : theme.colors.elevation.level2 }]}>
        {[...tabs, ...(isAdmin ? [{ key: 'admin' as const, label: 'Quản trị', icon: 'shield-crown' }] : [])].map(tab => {
          const active = activeTab === tab.key;
          return <Pressable key={tab.key} accessibilityRole="tab" accessibilityState={{ selected: active }} android_ripple={{ color: '#ff385c22', borderless: true }} onPress={() => selectTab(tab.key)} style={styles.navItem}>
            <View style={[styles.iconPill, active && { backgroundColor: dark ? '#3a1822' : theme.colors.secondaryContainer }]}>
              <MaterialCommunityIcons name={tab.icon as keyof typeof MaterialCommunityIcons.glyphMap} size={21} color={active ? (dark ? '#ff385c' : theme.colors.onSecondaryContainer) : theme.colors.onSurfaceVariant} />
            </View>
            <Text numberOfLines={1} style={[styles.navLabel, { color: active ? theme.colors.onSurface : theme.colors.onSurfaceVariant, fontWeight: active ? '700' : '400' }]}>{tab.label}</Text>
          </Pressable>;
        })}
      </View>
    </SafeAreaView>
  </PaperProvider></SafeAreaProvider>;
}

const styles = StyleSheet.create({
  safe: { flex: 1 }, body: { flex: 1 }, header: { minHeight: 58, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 10 }, brand: { color: '#e50914', fontSize: 26, fontWeight: '900', letterSpacing: -1.8, width: 112 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 2 }, headerIcon: { width: 40, height: 40, margin: 0 },
  quickSearch: { height: 44, fontSize: 14, backgroundColor: '#1f2937' }, searchOutline: { borderRadius: 24, borderColor: 'rgba(255,255,255,0.16)' },
  searchDropdown: { zIndex: 20, maxHeight: 270, marginHorizontal: 12, marginBottom: 8, overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', borderRadius: 16, backgroundColor: '#10121c' },
  searchResults: { maxHeight: 270 }, searchResult: { minHeight: 55, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#30303a' },
  searchPoster: { width: 32, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 5, backgroundColor: '#293142' }, searchResultText: { flex: 1 }, searchTitle: { fontWeight: '700' }, searchMeta: { color: '#9ca3af', fontSize: 11 }, noSearchResults: { padding: 16, color: '#9ca3af' },
  webNavShell: { alignItems: 'center', paddingHorizontal: 12, paddingBottom: 8 },
  webNav: { alignItems: 'center', justifyContent: 'center', gap: 2, padding: 4, borderRadius: 28, borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)', backgroundColor: 'rgba(40,40,40,0.88)' },
  webNavItem: { minHeight: 38, paddingHorizontal: 13, alignItems: 'center', justifyContent: 'center', borderRadius: 22 },
  webNavActive: { backgroundColor: 'rgba(255,56,92,0.18)' }, webNavText: { color: '#f3f4f6', fontSize: 12, fontWeight: '600' }, webNavTextActive: { color: '#ff7187' },
  nav: { minHeight: 66, flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 4, paddingTop: 5 }, navItem: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2, borderRadius: 14 }, iconPill: { minWidth: 46, height: 30, borderRadius: 16, alignItems: 'center', justifyContent: 'center' }, navLabel: { fontSize: 10 },
});
