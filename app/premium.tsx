import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Alert, Animated, Easing, Image, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { onboardingIllustrations } from '@/src/onboarding-illustrations';
import { PREMIUM_PLANS, PremiumPlanId, purchasePremium, restorePremiumPurchases, TRIAL_DAYS, TRIAL_REMINDER_DAY } from '@/src/lib/purchases';
import { getRevenueCatOfferings, packageForId } from '@/src/lib/revenuecat';
import type { PurchasesPackage } from 'react-native-purchases';
import { useTravel } from '@/src/store';
import { colors, fonts } from '@/src/theme';

type TimelineIcon = 'sparkles-outline' | 'notifications-outline' | 'checkmark-circle-outline';

const BENEFITS: Array<{ icon: keyof typeof Ionicons.glyphMap; text: string }> = [
  { icon: 'people-outline', text: 'Plan with your partner, friends and family' },
  { icon: 'map-outline', text: 'Shared itinerary, budget and packing lists' },
  { icon: 'sync-outline', text: 'Everything in sync in real time' },
];

const timelineFor = (hasTrial: boolean, planLabel: string, price?: string) => hasTrial
  ? [
      { day: 'Today', icon: 'sparkles-outline' as TimelineIcon, copy: 'Get instant access, unlock every feature' },
      { day: `Day ${TRIAL_REMINDER_DAY}`, icon: 'notifications-outline' as TimelineIcon, copy: 'Trial reminder, we will notify you before it ends' },
      { day: `Day ${TRIAL_DAYS}`, icon: 'checkmark-circle-outline' as TimelineIcon, copy: `Trial ends, you are charged for the ${planLabel} plan${price ? ` at ${price}` : ''} unless you cancel in the App Store` },
    ]
  : [
      { day: 'Today', icon: 'sparkles-outline' as TimelineIcon, copy: 'Get instant access, unlock every feature' },
      { day: 'After purchase', icon: 'checkmark-circle-outline' as TimelineIcon, copy: `Your ${planLabel} plan starts${price ? ` at ${price}` : ''}. Cancel any time in the App Store.` },
    ];

type DisplayPlan = (typeof PREMIUM_PLANS)[PremiumPlanId] & { aPackage?: PurchasesPackage; price?: string; detail?: string; introText?: string; total?: string };

function introDuration(introPrice: NonNullable<PurchasesPackage['product']['introPrice']>) {
  const unit = introPrice.periodUnit.toLowerCase();
  const label = introPrice.periodNumberOfUnits === 1 ? unit : `${unit}s`;
  return `${introPrice.periodNumberOfUnits} ${label} free`;
}

function planDetail(id: PremiumPlanId, aPackage?: PurchasesPackage) {
  const price = aPackage?.product.priceString;
  if (!price) return undefined;
  if (id === 'yearly') {
    const intro = aPackage.product.introPrice;
    return intro && intro.price === 0 ? `${introDuration(intro)}, then ${price} per year` : `${price} per year`;
  }
  if (id === 'monthly') return `${price} per month`;
  return `One-time purchase of ${price}`;
}

export default function PremiumScreen() {
  const params = useLocalSearchParams<{ after?: string | string[]; reason?: string | string[] }>();
  const after = Array.isArray(params.after) ? params.after[0] : params.after;
  const reason = Array.isArray(params.reason) ? params.reason[0] : params.reason;
  const { setPlan } = useTravel();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const reduceMotion = useReducedMotion();
  const [selectedPlan, setSelectedPlan] = useState<PremiumPlanId>('yearly');
  const [busy, setBusy] = useState(false);
  const [packages, setPackages] = useState<Partial<Record<PremiumPlanId, PurchasesPackage>>>({});
  const [offeringsLoading, setOfferingsLoading] = useState(true);
  const [offeringsError, setOfferingsError] = useState<string | undefined>();
  const [purchaseMessage, setPurchaseMessage] = useState<string | undefined>();
  const entrance = useRef(new Animated.Value(0)).current;
  const planPulse = useRef(new Animated.Value(1)).current;
  const compact = height < 740;
  const plan = PREMIUM_PLANS[selectedPlan];
  const selectedPackage = packages[selectedPlan];
  const displayPlan: DisplayPlan = {
    ...plan,
    aPackage: selectedPackage,
    price: selectedPackage?.product.priceString,
    detail: planDetail(selectedPlan, selectedPackage),
    introText: selectedPackage?.product.introPrice
      ? selectedPackage.product.introPrice.price === 0 ? `Includes ${introDuration(selectedPackage.product.introPrice)}` : 'Includes an introductory offer'
      : undefined,
    total: selectedPackage?.product.priceString,
  };
  const hasTrial = selectedPackage?.product.introPrice?.price === 0;
  const timeline = useMemo(() => timelineFor(hasTrial, displayPlan.label, displayPlan.price), [displayPlan.label, displayPlan.price, hasTrial]);
  const contextCopy = reason === 'trip-limit'
    ? 'Free keeps one active trip open at a time. Pro lets you keep every adventure in motion.'
    : reason === 'photo-limit'
      ? 'Free includes 20 photos per memory book. Pro keeps every memory in one place.'
      : 'Bring the people, plans and little memories that make a trip yours.';

  useEffect(() => {
    if (reduceMotion) {
      entrance.setValue(1);
      return;
    }
    entrance.setValue(0);
    Animated.timing(entrance, { toValue: 1, duration: 420, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [entrance, reduceMotion]);

  useEffect(() => {
    let active = true;
    setOfferingsLoading(true);
    void getRevenueCatOfferings().then((offerings) => {
      if (!active) return;
      const available = offerings?.current?.availablePackages ?? [];
      setPackages({
        monthly: packageForId(available, 'monthly'),
        yearly: packageForId(available, 'yearly'),
        lifetime: packageForId(available, 'lifetime'),
      });
      if (!offerings && Platform.OS !== 'web') setOfferingsError("We couldn't load the plans. Please try again in a moment.");
      setOfferingsLoading(false);
    }).catch(() => { if (active) { setOfferingsLoading(false); setOfferingsError("We couldn't load the plans. Please try again in a moment."); } });
    return () => { active = false; };
  }, []);

  const finish = () => {
    if (after === 'new-trip') router.replace('/new-trip' as never);
    else if (after === 'tabs') router.replace('/' as never);
    else if (router.canGoBack()) router.back();
    else router.replace('/' as never);
  };

  const showSuccessAndFinish = async (message: string) => {
    setPurchaseMessage(message);
    await new Promise((resolve) => setTimeout(resolve, 550));
    finish();
  };

  const selectPlan = (id: PremiumPlanId) => {
    if (id === selectedPlan) return;
    setSelectedPlan(id);
    if (reduceMotion) return;
    planPulse.setValue(0.97);
    Animated.spring(planPulse, { toValue: 1, friction: 8, tension: 120, useNativeDriver: true }).start();
  };

  const subscribe = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await purchasePremium(plan, selectedPackage);
      if (result.status === 'purchased' && result.isPlus) {
        setPlan('plus');
        await showSuccessAndFinish('Pro is now active.');
      } else if (result.status === 'purchased') {
        setPurchaseMessage('The purchase completed, but Travino Pro is not active yet. Please try Restore purchases.');
      } else if (result.status === 'error' || result.status === 'unavailable') {
        setPurchaseMessage(result.reason);
      }
    } finally {
      setBusy(false);
    }
  };

  const restore = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await restorePremiumPurchases();
      if (result.status === 'purchased' && result.isPlus) {
        setPlan('plus');
        await showSuccessAndFinish('Your purchases were restored.');
      } else if (result.status === 'purchased') {
        setPurchaseMessage('No active Travino Pro purchase was found.');
      } else if (result.status === 'error' || result.status === 'unavailable') {
        setPurchaseMessage(result.reason);
      }
    } finally {
      setBusy(false);
    }
  };

  const enter = (delay: number, distance = 16) => ({
    opacity: entrance,
    transform: [{ translateY: entrance.interpolate({ inputRange: [0, 1], outputRange: [distance + delay / 10, 0] }) }],
  });

  return <SafeAreaView style={s.safe} edges={['top', 'left', 'right', 'bottom']}>
    <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={[s.content, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
      <View style={s.topBar}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close paywall" onPress={finish} hitSlop={10} style={({ pressed }) => [s.closeButton, pressed && s.pressed]}>
          <Ionicons name="close" size={23} color={colors.text}/>
        </Pressable>
        <Text style={s.topLabel}>TRAVINO PRO</Text>
        <View style={s.closeSpacer}/>
      </View>

      <Animated.View style={[s.hero, enter(0, compact ? 10 : 18)]}>
        <Image accessibilityLabel="Happy Travino capybara" source={onboardingIllustrations.name} resizeMode="contain" style={[s.mascot, compact && s.mascotCompact]}/>
      </Animated.View>

      <Animated.View style={[s.headingBlock, enter(40, 18)]}>
        <Text accessibilityRole="header" style={[s.title, compact && s.titleCompact]}>{hasTrial ? `Plan trips together, for free for ${TRIAL_DAYS} days` : 'Plan trips together with Travino Pro'}</Text>
        <Text style={s.subtitle}>{contextCopy}</Text>
      </Animated.View>

      <Animated.View style={[s.timeline, enter(80, 18)]} accessibilityLabel={hasTrial ? 'Seven day free trial timeline' : 'Travino Pro purchase timeline'}>
        {timeline.map((item, index) => <View key={item.day} style={s.timelineRow}>
          <View style={s.timelineRail}>
            <View style={s.timelineDot}><Ionicons name={item.icon} size={15} color={colors.blue}/></View>
            {index < timeline.length - 1 ? <View style={s.timelineLine}/> : null}
          </View>
          <View style={s.timelineCopy}><Text style={s.timelineDay}>{item.day}</Text><Text style={s.timelineText}>{item.copy}</Text></View>
        </View>)}
      </Animated.View>

      <Animated.View style={[s.benefits, enter(120, 18)]}>
        {BENEFITS.map((benefit) => <View key={benefit.text} style={s.benefitRow}><View style={s.benefitIcon}><Ionicons name={benefit.icon} size={18} color={colors.blue}/></View><Text style={s.benefitText}>{benefit.text}</Text></View>)}
      </Animated.View>

      <Animated.View style={[s.plans, enter(160, 18)]} accessibilityLabel="Choose a premium plan">
        <PlanCard plan={{ ...PREMIUM_PLANS.monthly, aPackage: packages.monthly, price: packages.monthly?.product.priceString, detail: planDetail('monthly', packages.monthly) }} selected={selectedPlan === 'monthly'} pulse={planPulse} onPress={() => selectPlan('monthly')}/>
        <PlanCard plan={{ ...PREMIUM_PLANS.yearly, aPackage: packages.yearly, price: packages.yearly?.product.priceString, detail: planDetail('yearly', packages.yearly) }} selected={selectedPlan === 'yearly'} pulse={planPulse} onPress={() => selectPlan('yearly')}/>
        <PlanCard plan={{ ...PREMIUM_PLANS.lifetime, aPackage: packages.lifetime, price: packages.lifetime?.product.priceString, detail: planDetail('lifetime', packages.lifetime) }} selected={selectedPlan === 'lifetime'} pulse={planPulse} onPress={() => selectPlan('lifetime')}/>
      </Animated.View>

      <Animated.View style={[s.actionBlock, enter(200, 18)]}>
        {Platform.OS === 'web' ? <Text style={s.webMessage}>Purchases are available in the Travino app, not on the web.</Text> : <Pressable accessibilityRole="button" accessibilityLabel={`Try free and subscribe with the ${plan.label} plan`} disabled={busy || !selectedPackage} onPress={subscribe} style={({ pressed }) => [s.primaryButton, (busy || !selectedPackage) && s.disabled, pressed && !busy && s.pressed]}>
          {busy ? <ActivityIndicator color="#FFFFFF"/> : <><Text style={s.primaryButtonText}>{`Continue with ${displayPlan.price}`}</Text><Ionicons name="arrow-forward" size={19} color="#FFFFFF"/></>}
        </Pressable>}
        {displayPlan.introText ? <Text style={s.legalCopy}>{displayPlan.introText}. Cancel any time in the App Store.</Text> : null}
        {offeringsLoading ? <View style={s.statusRow}><ActivityIndicator size="small" color={colors.blue}/><Text style={s.statusText}>Loading store prices…</Text></View> : null}
        {offeringsError ? <Text style={s.errorText}>{offeringsError}</Text> : null}
        {purchaseMessage ? <Text style={s.statusText}>{purchaseMessage}</Text> : null}
        <View style={s.links}>
          {Platform.OS !== 'web' ? <Pressable accessibilityRole="button" accessibilityLabel="Restore purchases" onPress={restore} disabled={busy} hitSlop={8}><Text style={s.link}>Restore purchases</Text></Pressable> : null}
          {Platform.OS !== 'web' ? <Text style={s.linkDivider}>·</Text> : null}
          <Pressable accessibilityRole="link" accessibilityLabel="Terms of use" onPress={() => Alert.alert('Terms', 'TODO: Add the App Store terms URL before release.')} hitSlop={8}><Text style={s.link}>Terms</Text></Pressable>
          <Text style={s.linkDivider}>·</Text>
          <Pressable accessibilityRole="link" accessibilityLabel="Privacy policy" onPress={() => Alert.alert('Privacy', 'TODO: Add the privacy policy URL before release.')} hitSlop={8}><Text style={s.link}>Privacy</Text></Pressable>
        </View>
      </Animated.View>
    </ScrollView>
  </SafeAreaView>;
}

function PlanCard({ plan, selected, pulse, onPress }: { plan: DisplayPlan; selected: boolean; pulse: Animated.Value; onPress: () => void }) {
  return <Pressable accessibilityRole="radio" accessibilityLabel={`${plan.label}, ${plan.price ?? 'Loading price'}`} accessibilityState={{ selected }} onPress={onPress} style={({ pressed }) => [s.planPressable, pressed && s.pressed]}>
    <Animated.View style={[s.planCard, selected && s.selectedPlan, selected && { transform: [{ scale: pulse }] }]}>
      {plan.popular ? <View style={s.popularBadge}><Text style={s.popularText}>Popular</Text></View> : null}
      <View style={[s.planCheck, selected && s.planCheckSelected]}>{selected ? <Ionicons name="checkmark" size={17} color="#FFFFFF"/> : null}</View>
      <View style={s.planMain}><Text style={s.planLabel}>{plan.label}</Text>{plan.price ? <Text style={s.planPrice}>{plan.price}</Text> : <View style={s.planPriceLoading}><ActivityIndicator size="small" color={colors.blue}/><Text style={s.planLoadingText}>Loading price…</Text></View>}{plan.detail ? <Text style={s.planBilling}>{plan.detail}</Text> : null}</View>
    </Animated.View>
  </Pressable>;
}

function useReducedMotion() {
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion).catch(() => undefined);
    const subscription = AccessibilityInfo.addEventListener?.('reduceMotionChanged', setReduceMotion);
    return () => subscription?.remove?.();
  }, []);
  return reduceMotion;
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#FFFFFF' },
  content: { flexGrow: 1, width: '100%', maxWidth: 560, alignSelf: 'center', paddingHorizontal: 24, paddingTop: 4 },
  topBar: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  closeButton: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  closeSpacer: { width: 44, height: 44 },
  topLabel: { color: colors.muted, fontSize: 11, fontWeight: '800', letterSpacing: 1.3 },
  hero: { alignItems: 'center', justifyContent: 'center', height: 220, marginTop: 4 },
  mascot: { width: 300, height: 220 },
  mascotCompact: { width: 250, height: 184 },
  headingBlock: { alignItems: 'center', paddingHorizontal: 4 },
  title: { color: colors.text, fontFamily: fonts.heading, fontSize: 32, lineHeight: 38, letterSpacing: -0.6, textAlign: 'center' },
  titleCompact: { fontSize: 29, lineHeight: 35 },
  subtitle: { maxWidth: 380, marginTop: 10, color: colors.muted, fontSize: 15, lineHeight: 22, textAlign: 'center' },
  timeline: { marginTop: 22, paddingHorizontal: 2 },
  timelineRow: { minHeight: 58, flexDirection: 'row' },
  timelineRail: { width: 34, alignItems: 'center' },
  timelineDot: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.blueSoft, borderWidth: 1, borderColor: '#DCEBFF', zIndex: 1 },
  timelineLine: { position: 'absolute', top: 29, bottom: -2, width: 1, backgroundColor: '#CFE1FB' },
  timelineCopy: { flex: 1, paddingLeft: 12, paddingBottom: 14 },
  timelineDay: { color: colors.text, fontSize: 14, fontWeight: '800' },
  timelineText: { color: colors.muted, fontSize: 13, lineHeight: 18, marginTop: 2 },
  benefits: { marginTop: 8, gap: 10 },
  benefitRow: { minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 12 },
  benefitIcon: { width: 32, height: 32, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.blueSoft },
  benefitText: { flex: 1, color: colors.text, fontSize: 14, fontWeight: '700' },
  plans: { marginTop: 20, gap: 10 },
  planPressable: { borderRadius: 20 },
  planCard: { minHeight: 84, paddingVertical: 14, paddingHorizontal: 14, borderRadius: 20, borderWidth: 1, borderColor: colors.border, backgroundColor: '#FFFFFF', flexDirection: 'row', alignItems: 'center', gap: 12 },
  selectedPlan: { borderWidth: 2, borderColor: colors.blue, backgroundColor: '#F8FBFF' },
  popularBadge: { position: 'absolute', top: -10, right: 14, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, backgroundColor: '#FFD75A' },
  popularText: { color: '#5A4100', fontSize: 10, fontWeight: '900', letterSpacing: .2 },
  planCheck: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: colors.border, backgroundColor: 'transparent' },
  planCheckSelected: { borderColor: colors.blue, backgroundColor: colors.blue },
  planMain: { flex: 1, minWidth: 0 },
  planLabel: { color: colors.text, fontSize: 15, fontWeight: '900' },
  planPrice: { color: colors.blue, fontSize: 16, fontWeight: '900', marginTop: 2 },
  planPriceLoading: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 4 },
  planLoadingText: { color: colors.muted, fontSize: 13, fontWeight: '700' },
  planBilling: { color: colors.muted, fontSize: 11, lineHeight: 15, marginTop: 2 },
  planTotal: { minWidth: 90, alignItems: 'flex-end' },
  crossedOut: { color: colors.muted, fontSize: 11, textDecorationLine: 'line-through' },
  totalPrice: { color: colors.text, fontSize: 12, fontWeight: '800', marginTop: 2, textAlign: 'right' },
  actionBlock: { marginTop: 20, alignItems: 'center' },
  primaryButton: { width: '100%', minHeight: 58, borderRadius: 20, paddingHorizontal: 18, backgroundColor: colors.blue, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  primaryButtonText: { color: '#FFFFFF', fontSize: 15, fontWeight: '900', textAlign: 'center' },
  legalCopy: { color: colors.muted, fontSize: 11, lineHeight: 16, textAlign: 'center', marginTop: 9 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  statusText: { color: colors.muted, fontSize: 12, textAlign: 'center', marginTop: 8 },
  errorText: { color: '#A33B3B', fontSize: 12, lineHeight: 17, textAlign: 'center', marginTop: 10 },
  webMessage: { color: colors.muted, fontSize: 13, lineHeight: 19, textAlign: 'center', paddingVertical: 12 },
  links: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, marginTop: 12, marginBottom: 4 },
  link: { color: colors.blue, fontSize: 12, fontWeight: '800' },
  linkDivider: { color: colors.border, fontSize: 13 },
  pressed: { transform: [{ scale: 0.97 }], opacity: 0.88 },
  disabled: { opacity: 0.6 },
});
