import { MovieApp } from './src/app/MovieApp';
import { ClerkProvider } from '@clerk/expo';
import { tokenCache } from '@clerk/expo/token-cache';
import { Text } from 'react-native';

export default function App() {
  const key = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;
  if (!key) return <Text>Thiếu EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY trong apps/mobile/.env.</Text>;
  return <ClerkProvider publishableKey={key} tokenCache={tokenCache}><MovieApp /></ClerkProvider>;
}
