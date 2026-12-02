// GarantiyAid design tokens. Screens import `colors` and `fonts`; shared components also use the
// radius, spacing, and elevation scales so that every screen keeps the same rhythm.
// Brand colors match the GarantiyAid staff web app (shared-frontend/src/index.css), so both read as one system.
export const colors = {
  primary: '#0A5CA8',
  primaryPressed: '#084A87',
  onPrimary: '#FFFFFF',
  primarySoft: '#EEF6FF',
  primaryTint: '#D3E5F7',
  navy: '#06264D',
  accent: '#27B8E8',
  accentSoft: '#E3F6FD',
  green: '#16A57A',
  // Darker green for text and filled buttons; #16A57A is used for icons and fills only.
  greenInk: '#087A5B',
  greenSoft: '#ECFDF5',
  surface: '#F8FAFC',
  card: '#FFFFFF',
  text: '#10213A',
  muted: '#5F7087',
  subtle: '#8A99AD',
  outline: '#DBE4EE',
  amber: '#A95408',
  amberSoft: '#FFF8E8',
  error: '#B4232C',
  errorSoft: '#FFF1F2',
  shade: 'rgba(6,38,77,0.55)',
};
export const fonts = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
};
export const radius = { sm: 10, md: 14, lg: 18, xl: 24, pill: 999 };
export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 28 };
// boxShadow is supported by React Native's New Architecture and by react-native-web.
// Light shadows, as on the web app; borders carry most of the separation.
export const elevation = {
  card: '0px 1px 3px rgba(15, 35, 60, 0.06)',
  raised: '0px 6px 18px rgba(15, 35, 60, 0.08)',
  button: '0px 2px 6px rgba(10, 92, 168, 0.18)',
};
