import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Image, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, fonts } from '@/src/theme';

const TRAVINO_LOGO = require('@/assets/icon.png');
const SUPPORT_EMAIL = 'support@travino.site';
const SUPPORT_MAILTO = `mailto:${SUPPORT_EMAIL}`;

export default function SupportScreen() {
  return <ScrollView style={s.page} contentContainerStyle={s.content}>
    <View style={s.topLine}/>
    <View style={s.header}>
      <View style={s.wordmark}><Image accessibilityLabel="Travino logo" source={TRAVINO_LOGO} style={s.logo}/><Text style={s.brand}>Travino</Text></View>
      <Pressable accessibilityRole="link" accessibilityLabel="Back to Travino" onPress={() => router.replace('/' as never)} style={({ pressed }) => [s.back, pressed && s.pressed]}>
        <Ionicons name="arrow-back" size={17} color={colors.blue}/><Text style={s.backText}>Back to Travino</Text>
      </Pressable>
    </View>

    <View style={s.main}>
      <Text style={s.kicker}>TRAVINO SUPPORT</Text>
      <Text accessibilityRole="header" style={s.title}>How can we help?</Text>
      <Text style={s.intro}>We are here to help with app problems, questions, feedback and ideas for future features.</Text>

      <View style={s.card}>
        <View style={s.icon}><Ionicons name="chatbubble-ellipses-outline" size={22} color={colors.blue}/></View>
        <View style={s.cardCopy}>
          <Text style={s.cardTitle}>Get in touch</Text>
          <Text style={s.body}>For app problems, questions, feedback or feature ideas, email us at</Text>
          <Pressable accessibilityRole="link" accessibilityLabel={`Email ${SUPPORT_EMAIL}`} onPress={() => Linking.openURL(SUPPORT_MAILTO)} style={({ pressed }) => [s.emailLink, pressed && s.pressed]}>
            <Text style={s.email}>{SUPPORT_EMAIL}</Text>
          </Pressable>
        </View>
      </View>

      <View style={s.card}>
        <View style={s.icon}><Ionicons name="document-text-outline" size={22} color={colors.blue}/></View>
        <View style={s.cardCopy}>
          <Text style={s.cardTitle}>What to include</Text>
          <Text style={s.body}>Please describe what happened and include your device, iOS version and Travino app version. A relevant screenshot can help us understand the issue.</Text>
          <Text style={s.note}>Please do not send passwords, payment details or other sensitive information.</Text>
        </View>
      </View>
    </View>

    <View style={s.footer}>
      <View style={s.footerBrandRow}><Image accessibilityLabel="Travino logo" source={TRAVINO_LOGO} style={s.footerLogo}/><Text style={s.footerBrand}>Travino</Text></View>
      <Text style={s.footerCopy}>Made for the people you want to travel with.</Text>
    </View>
  </ScrollView>;
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#F8FAFF' },
  content: { flexGrow: 1, paddingHorizontal: 24, paddingBottom: 42 },
  topLine: { height: 4, backgroundColor: colors.blue, marginHorizontal: -24 },
  header: { maxWidth: 1120, width: '100%', alignSelf: 'center', paddingTop: 27, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  wordmark: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  logo: { width: 36, height: 36, borderRadius: 12 },
  brand: { color: colors.text, fontFamily: fonts.heading, fontSize: 21, fontWeight: '700' },
  back: { minHeight: 42, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 6 },
  backText: { color: colors.blue, fontSize: 13, fontWeight: '800' },
  pressed: { opacity: 0.72 },
  main: { width: '100%', maxWidth: 760, alignSelf: 'center', paddingVertical: 86 },
  kicker: { color: colors.blue, fontSize: 11, fontWeight: '800', letterSpacing: 1.3, textAlign: 'center' },
  title: { color: colors.text, fontFamily: fonts.heading, fontSize: 48, lineHeight: 56, textAlign: 'center', marginTop: 10 },
  intro: { color: '#66728A', fontSize: 18, lineHeight: 28, textAlign: 'center', maxWidth: 600, alignSelf: 'center', marginTop: 18 },
  card: { marginTop: 28, padding: 24, borderRadius: 20, borderWidth: 1, borderColor: '#DFE8F6', backgroundColor: '#FFFFFF', flexDirection: 'row', gap: 16 },
  icon: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.blueSoft },
  cardCopy: { flex: 1, minWidth: 0 },
  cardTitle: { color: colors.text, fontFamily: fonts.heading, fontSize: 20, lineHeight: 26 },
  body: { color: '#687387', fontSize: 15, lineHeight: 24, marginTop: 7 },
  emailLink: { alignSelf: 'flex-start', minHeight: 42, justifyContent: 'center', marginTop: 6 },
  email: { color: colors.blue, fontSize: 15, lineHeight: 22, fontWeight: '800', textDecorationLine: 'underline' },
  note: { color: '#8A6070', fontSize: 13, lineHeight: 20, marginTop: 12 },
  footer: { maxWidth: 1120, width: '100%', alignSelf: 'center', paddingTop: 32, gap: 8 },
  footerBrandRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  footerLogo: { width: 24, height: 24, borderRadius: 8 },
  footerBrand: { color: colors.text, fontFamily: fonts.heading, fontSize: 14, fontWeight: '700' },
  footerCopy: { color: '#8490A4', fontSize: 12 },
});
