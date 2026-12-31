import { Ionicons } from '@expo/vector-icons';
import { useEventListener } from 'expo';
import * as Haptics from 'expo-haptics';
import { useVideoPlayer, VideoView } from 'expo-video';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Alert, Animated, Easing, Image, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { onboardingIllustrations } from '@/src/onboarding-illustrations';
import { PREMIUM_PLANS, PremiumPlanId, purchasePremium, restorePremiumPurchases, TRIAL_DAYS } from '@/src/lib/purchases';
import { getRevenueCatOfferings, packageForId } from '@/src/lib/revenuecat';
import { premiumFreeRoute, premiumOfferingsPhase } from '@/src/lib/premium-ui';
import type { PurchasesPackage } from 'react-native-purchases';
import { useTravel } from '@/src/store';
import { colors, fonts } from '@/src/theme';

const UNLOCK_VIDEO = require('@/assets/unlock-capybara.mov');

const BENEFITS: Array<{ icon: keyof typeof Ionicons.glyphMap; text: string }> = [
  { icon: 'people-outline', text: 'Plan together' },
  { icon: 'map-outline', text: 'Shared trip plans' },
  { icon: 'sync-outline', text: 'Everything in sync' },
];

type DisplayPlan = (typeof PREMIUM_PLANS)[PremiumPlanId] & { aPackage?: PurchasesPackage; price?: string; detail?: string; introText?: string };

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
  const { height } = useWindowDimensions();
  const reduceMotion = useReducedMotion();
  const [selectedPlan, setSelectedPlan] = useState<PremiumPlanId>('yearly');
  const [busy, setBusy] = useState(false);
  const [packages, setPackages] = useState<Partial<Record<PremiumPlanId, PurchasesPackage>>>({});
  const [offeringsLoading, setOfferingsLoading] = useState(Platform.OS !== 'web');
  const [offeringsError, setOfferingsError] = useState<string | undefined>();
  const [purchaseMessage, setPurchaseMessage] = useState<string | undefined>();
  const [showUnlock, setShowUnlock] = useState(false);
  const entrance = useRef(new Animated.Value(0)).current;
  const planPulse = useRef(new Animated.Value(1)).current;
  const compact = height < 740;
  const veryCompact = height < 690;
  const plan = PREMIUM_PLANS[selectedPlan];
  const offeringsPhase = premiumOfferingsPhase(Platform.OS, offeringsLoading, offeringsError, packages);
  const selectedPackage = packages[selectedPlan];
  const displayPlan: DisplayPlan = {
    ...plan,
    aPackage: selectedPackage,
    price: selectedPackage?.product.priceString,
    detail: planDetail(selectedPlan, selectedPackage),
    introText: selectedPackage?.product.introPrice
      ? selectedPackage.product.introPrice.price === 0 ? `${introDuration(selectedPackage.product.introPrice)}, then ${selectedPackage.product.priceString}` : 'Introductory offer available'
      : undefined,
  };
  const hasTrial = selectedPackage?.product.introPrice?.price === 0;
  const contextCopy = reason === 'trip-limit'
    ? 'Keep every adventure open at once.'
    : reason === 'photo-limit'
      ? 'Keep every memory in one place.'
      : 'Bring every plan and memory together.';

  useEffect(() => {
    if (reduceMotion) {
      entrance.setValue(1);
      return;
    }
    entrance.setValue(0);
    Animated.timing(entrance, { toValue: 1, duration: 360, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [entrance, reduceMotion]);

  const offeringsRequest = useRef(0);
  const loadOfferings = useCallback(async () => {
    const requestId = ++offeringsRequest.current;
    setOfferingsLoading(true);
    setOfferingsError(undefined);
    setPackages({});
    if (Platform.OS === 'web') {
      setOfferingsLoading(false);
      return;
    }
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const offerings = await new Promise<Awaited<ReturnType<typeof getRevenueCatOfferings>>>((resolve, reject) => {
        timeout = setTimeout(() => reject(new Error('RevenueCat offerings request timed out')), 10000);
        void getRevenueCatOfferings().then(resolve, reject);
      });
      if (requestId !== offeringsRequest.current) return;
      const available = offerings?.current?.availablePackages ?? [];
      const nextPackages = {
        monthly: packageForId(available, 'monthly'),
        yearly: packageForId(available, 'yearly'),
        lifetime: packageForId(available, 'lifetime'),
      };
      setPackages(nextPackages);
      if (!offerings || !Object.values(nextPackages).some(Boolean)) {
        setOfferingsError("We couldn't load the plans right now. Please try again.");
      }
    } catch {
      if (requestId === offeringsRequest.current) setOfferingsError("We couldn't load the plans right now. Please try again.");
    } finally {
      if (timeout) clearTimeout(timeout);
      if (requestId === offeringsRequest.current) setOfferingsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOfferings();
    return () => { offeringsRequest.current += 1; };
  }, [loadOfferings]);

  const skip = () => router.replace(premiumFreeRoute(after) as never);

  const finish = () => {
    if (after === 'new-trip') router.replace('/new-trip' as never);
    else if (after === 'tabs') router.replace('/' as never);
    else if (router.canGoBack()) router.back();
    else router.replace('/' as never);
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
    setPurchaseMessage(undefined);
    try {
      const result = await purchasePremium(plan, selectedPackage);
      if (result.status === 'purchased' && result.isPlus) {
        setPlan('plus');
        setShowUnlock(true);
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
    setPurchaseMessage(undefined);
    try {
      const result = await restorePremiumPurchases();
      if (result.status === 'purchased' && result.isPlus) {
        setPlan('plus');
        setShowUnlock(true);
      } else if (result.status === 'purchased') {
        setPurchaseMessage('No active Travino Pro purchase was found.');
      } else if (result.status === 'error' || result.status === 'unavailable') {
        setPurchaseMessage(result.reason);
      }
    } finally {
      setBusy(false);
    }
  };

  const enter = (delay: number, distance = 12) => ({
    opacity: entrance,
    transform: [{ translateY: entrance.interpolate({ inputRange: [0, 1], outputRange: [distance + delay / 12, 0] }) }],
  });

  if (Platform.OS === 'web') return <WebPremiumInfo/>;

  if (showUnlock) return <UnlockCelebration reduceMotion={reduceMotion} onContinue={finish}/>;

  return <SafeAreaView style={s.safe} edges={['top', 'left', 'right', 'bottom']}>
    <ScrollView contentContainerStyle={[s.content, compact && s.contentCompact, veryCompact && s.contentVeryCompact]} showsVerticalScrollIndicator={false}>
      <View style={s.topBar}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close paywall" onPress={finish} hitSlop={10} style={({ pressed }) => [s.closeButton, pressed && s.pressed]}>
          <Ionicons name="close" size={22} color={colors.text}/>
        </Pressable>
        <Text style={s.topLabel}>TRAVINO PRO</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Skip Travino Pro" onPress={skip} hitSlop={8} style={({ pressed }) => [s.skipButton, pressed && s.pressed]}><Text style={s.skipText}>Skip</Text></Pressable>
      </View>

      <Animated.View style={[s.hero, compact && s.heroCompact, veryCompact && s.heroVeryCompact, enter(0, compact ? 8 : 14)]}>
        <Image accessibilityLabel="Happy Travino capybara" source={onboardingIllustrations.name} resizeMode="contain" style={[s.mascot, compact && s.mascotCompact, veryCompact && s.mascotVeryCompact]}/>
      </Animated.View>

      <Animated.View style={[s.headingBlock, enter(30, 14)]}>
        <Text accessibilityRole="header" style={[s.title, compact && s.titleCompact]}>{hasTrial ? `Plan trips together, for free for ${TRIAL_DAYS} days` : 'Plan trips together with Travino Pro'}</Text>
        <Text style={s.subtitle}>{contextCopy}</Text>
      </Animated.View>

      <Animated.View style={[s.benefits, enter(60, 14)]} accessibilityLabel="Travino Pro benefits">
        {BENEFITS.map((benefit) => <View key={benefit.text} style={s.benefitRow}><View style={s.benefitIcon}><Ionicons name={benefit.icon} size={16} color={colors.blue}/></View><Text style={s.benefitText}>{benefit.text}</Text></View>)}
      </Animated.View>

      <Animated.View style={[s.plans, compact && s.plansCompact, enter(90, 14)]} accessibilityLabel="Choose a premium plan">
        <PlanCard plan={{ ...PREMIUM_PLANS.yearly, aPackage: packages.yearly, price: packages.yearly?.product.priceString, detail: planDetail('yearly', packages.yearly) }} selected={selectedPlan === 'yearly'} pulse={planPulse} loading={offeringsLoading} onPress={() => selectPlan('yearly')}/>
        <PlanCard plan={{ ...PREMIUM_PLANS.monthly, aPackage: packages.monthly, price: packages.monthly?.product.priceString, detail: planDetail('monthly', packages.monthly) }} selected={selectedPlan === 'monthly'} pulse={planPulse} loading={offeringsLoading} onPress={() => selectPlan('monthly')}/>
        <PlanCard plan={{ ...PREMIUM_PLANS.lifetime, aPackage: packages.lifetime, price: packages.lifetime?.product.priceString, detail: planDetail('lifetime', packages.lifetime) }} selected={selectedPlan === 'lifetime'} pulse={planPulse} loading={offeringsLoading} onPress={() => selectPlan('lifetime')}/>
      </Animated.View>

      <Animated.View style={[s.actionBlock, compact && s.actionBlockCompact, enter(120, 14)]}>
        {offeringsPhase === 'unsupported' ? <Text style={s.webMessage}>Purchases are available in the Travino app, not on the web.</Text> : <Pressable accessibilityRole="button" accessibilityLabel={`Try free and subscribe with the ${plan.label} plan`} disabled={busy || !selectedPackage} onPress={subscribe} style={({ pressed }) => [s.primaryButton, compact && s.primaryButtonCompact, (busy || !selectedPackage) && s.disabled, pressed && !busy && s.pressed]}>
          {busy ? <ActivityIndicator color="#FFFFFF"/> : <><Text style={s.primaryButtonText}>{displayPlan.price ? `Try ${displayPlan.price}` : 'Choose a plan'}</Text><Ionicons name="arrow-forward" size={18} color="#FFFFFF"/></>}
        </Pressable>}
        {displayPlan.detail ? <Text style={s.legalCopy}>{displayPlan.detail}. Cancel any time in the App Store.</Text> : null}
        {offeringsPhase === 'loading' ? <View style={s.statusRow}><ActivityIndicator size="small" color={colors.blue}/><Text style={s.statusText}>Loading store prices…</Text></View> : null}
        {offeringsPhase === 'empty' ? <View style={s.errorRow}><Text accessibilityRole="alert" style={s.errorText}>Plans are temporarily unavailable.</Text><Pressable accessibilityRole="button" accessibilityLabel="Try loading plans again" onPress={() => void loadOfferings()} hitSlop={8}><Text style={s.retryText}>Try again</Text></Pressable></View> : null}
        {offeringsPhase === 'error' ? <View style={s.errorRow}><Text accessibilityRole="alert" style={s.errorText}>{offeringsError}</Text><Pressable accessibilityRole="button" accessibilityLabel="Try loading plans again" onPress={() => void loadOfferings()} hitSlop={8}><Text style={s.retryText}>Try again</Text></Pressable></View> : null}
        {purchaseMessage ? <Text style={s.statusText}>{purchaseMessage}</Text> : null}
        <View style={s.links}>
          <Pressable accessibilityRole="button" accessibilityLabel="Restore purchases" onPress={restore} disabled={busy} hitSlop={8}><Text style={s.link}>Restore purchases</Text></Pressable>
          <Text style={s.linkDivider}>·</Text>
          <Pressable accessibilityRole="link" accessibilityLabel="Terms of use" onPress={() => Alert.alert('Terms', 'TODO: Add the App Store terms URL before release.')} hitSlop={8}><Text style={s.link}>Terms</Text></Pressable>
          <Text style={s.linkDivider}>·</Text>
          <Pressable accessibilityRole="link" accessibilityLabel="Privacy policy" onPress={() => Alert.alert('Privacy', 'TODO: Add the privacy policy URL before release.')} hitSlop={8}><Text style={s.link}>Privacy</Text></Pressable>
        </View>
      </Animated.View>
    </ScrollView>
  </SafeAreaView>;
}

function WebPremiumInfo() {
  return <SafeAreaView style={s.webInfoSafe} edges={['top', 'left', 'right', 'bottom']}>
    <View style={s.webInfo}>
      <Text accessibilityRole="header" style={s.webInfoTitle}>Travino is an iOS app</Text>
      <Text style={s.webInfoCopy}>Travino Pro and subscriptions are available in the Travino app. Visit the homepage to learn more and join the waitlist.</Text>
      <Pressable accessibilityRole="link" accessibilityLabel="Back to Travino homepage" onPress={() => router.replace('/' as never)} style={({ pressed }) => [s.webInfoButton, pressed && s.pressed]}>
        <Text style={s.webInfoButtonText}>Back to Travino</Text>
      </Pressable>
    </View>
  </SafeAreaView>;
}

function PlanCard({ plan, selected, pulse, loading, onPress }: { plan: DisplayPlan; selected: boolean; pulse: Animated.Value; loading: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="radio" accessibilityLabel={`${plan.label}, ${plan.price ?? 'Loading price'}`} accessibilityState={{ selected }} onPress={onPress} style={({ pressed }) => [s.planPressable, pressed && s.pressed]}>
    <Animated.View style={[s.planCard, selected && s.selectedPlan, selected && { transform: [{ scale: pulse }] }]}>
      {plan.popular ? <View style={s.popularBadge}><Text style={s.popularText}>Popular</Text></View> : null}
      <View style={[s.planCheck, selected && s.planCheckSelected]}>{selected ? <Ionicons name="checkmark" size={15} color="#FFFFFF"/> : null}</View>
      <View style={s.planMain}><Text style={s.planLabel}>{plan.label}</Text>{plan.price ? <Text style={s.planPrice}>{plan.price}</Text> : loading ? <View style={s.planPriceLoading}><ActivityIndicator size="small" color={colors.blue}/></View> : <Text style={s.planUnavailable}>Unavailable</Text>}{plan.detail ? <Text style={s.planBilling}>{plan.detail}</Text> : null}</View>
    </Animated.View>
  </Pressable>;
}

function UnlockCelebration({ reduceMotion, onContinue }: { reduceMotion: boolean; onContinue: () => void }) {
  const [videoFailed, setVideoFailed] = useState(Platform.OS === 'web');
  const [videoReady, setVideoReady] = useState(false);
  const videoReadyRef = useRef(false);
  const entrance = useRef(new Animated.Value(0)).current;
  const sparkle = useRef(new Animated.Value(0)).current;
  const endTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const fallbackTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const player = useVideoPlayer(UNLOCK_VIDEO, (videoPlayer) => {
    videoPlayer.loop = false;
    videoPlayer.muted = true;
    videoPlayer.play();
  });

  useEventListener(player, 'statusChange', ({ status }) => {
    if (status === 'readyToPlay') {
      videoReadyRef.current = true;
      setVideoReady(true);
    }
    if (status === 'error') setVideoFailed(true);
  });
  useEventListener(player, 'playToEnd', () => {
    if (endTimer.current) clearTimeout(endTimer.current);
    endTimer.current = setTimeout(onContinue, 1000);
  });

  useEffect(() => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    if (reduceMotion) {
      entrance.setValue(1);
      sparkle.setValue(1);
    } else {
      Animated.parallel([
        Animated.timing(entrance, { toValue: 1, duration: 420, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
        Animated.sequence([
          Animated.timing(sparkle, { toValue: 1, duration: 360, useNativeDriver: true }),
          Animated.timing(sparkle, { toValue: 0.55, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        ]),
      ]).start();
    }
    fallbackTimer.current = setTimeout(() => setVideoFailed((failed) => failed || !videoReadyRef.current), 4500);
    return () => {
      if (endTimer.current) clearTimeout(endTimer.current);
      if (fallbackTimer.current) clearTimeout(fallbackTimer.current);
    };
  }, [entrance, reduceMotion, sparkle]);

  return <SafeAreaView style={s.successSafe} edges={['top', 'bottom', 'left', 'right']}>
    <View style={s.successContent}>
      <Animated.View style={[s.successVideoWrap, { opacity: entrance, transform: [{ scale: entrance.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }] }]}>
        {!videoFailed ? <VideoView player={player} nativeControls={false} contentFit="contain" style={s.successVideo} onFirstFrameRender={() => { videoReadyRef.current = true; setVideoReady(true); }}/> : <View style={s.videoFallback}><Ionicons name="sparkles" size={48} color={colors.blue}/></View>}
        {!videoReady && !videoFailed ? <ActivityIndicator color={colors.blue} style={s.videoLoader}/> : null}
        <Animated.View pointerEvents="none" style={[s.sparkle, s.sparkleOne, { opacity: sparkle, transform: [{ scale: sparkle.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1] }) }] }]}><Ionicons name="sparkles" size={22} color="#FFD75A"/></Animated.View>
        <Animated.View pointerEvents="none" style={[s.sparkle, s.sparkleTwo, { opacity: sparkle, transform: [{ scale: sparkle.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1] }) }] }]}><Ionicons name="sparkles" size={17} color={colors.blue}/></Animated.View>
      </Animated.View>
      <Animated.View style={[s.successTextBlock, { opacity: entrance, transform: [{ scale: entrance.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) }] }]}>
        <Text accessibilityRole="header" style={s.successTitle}>Travino Pro unlocked</Text>
        <Text style={s.successSubtitle}>Every plan and memory is ready for you.</Text>
      </Animated.View>
      <Pressable accessibilityRole="button" accessibilityLabel="Continue" onPress={onContinue} style={({ pressed }) => [s.successButton, pressed && s.pressed]}><Text style={s.successButtonText}>Continue</Text></Pressable>
    </View>
  </SafeAreaView>;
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
  content: { flex: 1, width: '100%', maxWidth: 560, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 2, paddingBottom: 4 },
  contentCompact: { paddingHorizontal: 18 },
  contentVeryCompact: { paddingHorizontal: 16 },
  topBar: { minHeight: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  closeButton: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  skipButton: { minWidth: 64, minHeight: 44, paddingHorizontal: 10, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  skipText: { color: colors.blue, fontSize: 13, fontWeight: '800' },
  topLabel: { color: colors.muted, fontSize: 10, fontWeight: '800', letterSpacing: 1.2 },
  hero: { alignItems: 'center', justifyContent: 'center', height: 116, marginTop: 1 },
  heroCompact: { height: 88 },
  heroVeryCompact: { height: 76 },
  mascot: { width: 164, height: 116 },
  mascotCompact: { width: 128, height: 90 },
  mascotVeryCompact: { width: 112, height: 78 },
  headingBlock: { alignItems: 'center', paddingHorizontal: 3 },
  title: { color: colors.text, fontFamily: fonts.heading, fontSize: 25, lineHeight: 30, letterSpacing: -0.4, textAlign: 'center' },
  titleCompact: { fontSize: 22, lineHeight: 26 },
  subtitle: { maxWidth: 360, marginTop: 4, color: colors.muted, fontSize: 12, lineHeight: 17, textAlign: 'center' },
  benefits: { marginTop: 10, gap: 5 },
  benefitRow: { minHeight: 26, flexDirection: 'row', alignItems: 'center', gap: 9 },
  benefitIcon: { width: 24, height: 24, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.blueSoft },
  benefitText: { flex: 1, color: colors.text, fontSize: 12, fontWeight: '700' },
  plans: { marginTop: 11, gap: 6 },
  plansCompact: { marginTop: 8, gap: 5 },
  planPressable: { borderRadius: 15 },
  planCard: { minHeight: 58, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 15, borderWidth: 1, borderColor: colors.border, backgroundColor: '#FFFFFF', flexDirection: 'row', alignItems: 'center', gap: 9 },
  selectedPlan: { borderWidth: 2, borderColor: colors.blue, backgroundColor: '#F8FBFF' },
  popularBadge: { position: 'absolute', top: -8, right: 10, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, backgroundColor: '#FFD75A' },
  popularText: { color: '#5A4100', fontSize: 9, fontWeight: '900', letterSpacing: .2 },
  planCheck: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: colors.border, backgroundColor: 'transparent' },
  planCheckSelected: { borderColor: colors.blue, backgroundColor: colors.blue },
  planMain: { flex: 1, minWidth: 0 },
  planLabel: { color: colors.text, fontSize: 13, fontWeight: '900' },
  planPrice: { color: colors.blue, fontSize: 14, fontWeight: '900', marginTop: 1 },
  planPriceLoading: { height: 17, justifyContent: 'center', marginTop: 1 },
  planUnavailable: { color: colors.muted, fontSize: 12, fontWeight: '700', marginTop: 1 },
  planBilling: { color: colors.muted, fontSize: 10, lineHeight: 13, marginTop: 1 },
  actionBlock: { marginTop: 11, alignItems: 'center' },
  actionBlockCompact: { marginTop: 8 },
  primaryButton: { width: '100%', minHeight: 48, borderRadius: 16, paddingHorizontal: 16, backgroundColor: colors.blue, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  primaryButtonCompact: { minHeight: 44, borderRadius: 15 },
  primaryButtonText: { color: '#FFFFFF', fontSize: 14, fontWeight: '900', textAlign: 'center' },
  legalCopy: { color: colors.muted, fontSize: 10, lineHeight: 14, textAlign: 'center', marginTop: 5 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 5 },
  statusText: { color: colors.muted, fontSize: 11, textAlign: 'center', marginTop: 5 },
  errorRow: { width: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, marginTop: 5 },
  errorText: { color: '#A33B3B', flexShrink: 1, fontSize: 11, lineHeight: 15, textAlign: 'center' },
  retryText: { color: colors.blue, fontSize: 11, fontWeight: '800' },
  webMessage: { color: colors.muted, fontSize: 12, lineHeight: 17, textAlign: 'center', paddingVertical: 8 },
  links: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 6, marginBottom: 0 },
  link: { color: colors.blue, fontSize: 11, fontWeight: '800' },
  linkDivider: { color: colors.border, fontSize: 12 },
  pressed: { transform: [{ scale: 0.97 }], opacity: 0.88 },
  disabled: { opacity: 0.6 },
  successSafe: { flex: 1, backgroundColor: '#FFFFFF' },
  successContent: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24, gap: 16 },
  successVideoWrap: { width: '100%', maxWidth: 360, height: 300, position: 'relative', alignItems: 'center', justifyContent: 'center' },
  successVideo: { width: '100%', height: '100%', backgroundColor: '#FFFFFF' },
  videoFallback: { width: 116, height: 116, borderRadius: 58, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.blueSoft },
  videoLoader: { position: 'absolute' },
  sparkle: { position: 'absolute' },
  sparkleOne: { top: 26, right: 30 },
  sparkleTwo: { top: 84, left: 24 },
  successTextBlock: { alignItems: 'center', gap: 5 },
  successTitle: { color: colors.text, fontFamily: fonts.heading, fontSize: 28, lineHeight: 34, textAlign: 'center' },
  successSubtitle: { color: colors.muted, fontSize: 13, lineHeight: 18, textAlign: 'center' },
  successButton: { width: '100%', maxWidth: 360, minHeight: 50, borderRadius: 16, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  successButtonText: { color: '#FFFFFF', fontSize: 15, fontWeight: '900' },
  webInfoSafe: { flex: 1, backgroundColor: colors.background },
  webInfo: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 },
  webInfoTitle: { color: colors.text, fontFamily: fonts.heading, fontSize: 28, lineHeight: 34, fontWeight: '900', textAlign: 'center' },
  webInfoCopy: { color: colors.muted, fontSize: 15, lineHeight: 23, maxWidth: 460, textAlign: 'center' },
  webInfoButton: { minHeight: 48, borderRadius: 15, paddingHorizontal: 22, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center' },
  webInfoButtonText: { color: '#FFFFFF', fontSize: 14, fontWeight: '900' },
});
