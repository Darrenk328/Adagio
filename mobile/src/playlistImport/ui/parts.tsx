// Small building blocks shared by the import screens, so they all look and
// behave the same (and all follow the accessibility rules in one place).

import React from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../../theme/colors';
import { card, mutedCard, primaryButton, radius, space, TOUCH_TARGET, type } from '../../theme/design';
import { YOUTUBE_BRAND_NAME, YOUTUBE_TERMS_LABEL, YOUTUBE_TERMS_URL } from '../constants';

/** A scrolling page with the standard padding and a big title. */
export function ImportPage({
  title,
  intro,
  children,
  footer,
}: {
  title: string;
  intro?: string;
  children: React.ReactNode;
  /** Stays below the scrolling part (the Continue button). */
  footer?: React.ReactNode;
}) {
  return (
    <View style={styles.page}>
      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
      >
        <Text accessibilityRole="header" style={styles.pageTitle}>
          {title}
        </Text>
        {intro ? <Text style={styles.intro}>{intro}</Text> : null}
        {children}
      </ScrollView>
      {footer ? <View style={styles.footer}>{footer}</View> : null}
    </View>
  );
}

export function SectionLabel({ children }: { children: string }) {
  return (
    <Text accessibilityRole="header" style={styles.sectionLabel}>
      {children}
    </Text>
  );
}

export function PrimaryButton({
  label,
  onPress,
  disabled,
  hint,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  hint?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [primaryButton, disabled && styles.disabled, pressed && styles.pressed]}
    >
      <Text style={styles.primaryText}>{label}</Text>
    </Pressable>
  );
}

export function SecondaryButton({
  label,
  onPress,
  disabled,
  hint,
  icon,
  style,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  hint?: string;
  icon?: keyof typeof Ionicons.glyphMap;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.secondary, style, disabled && styles.disabled, pressed && styles.pressed]}
    >
      {icon ? <Ionicons name={icon} size={18} color={colors.text} style={styles.secondaryIcon} /> : null}
      <Text style={styles.secondaryText}>{label}</Text>
    </Pressable>
  );
}

/** A line of text that opens a web page. VoiceOver reads it as a link. */
export function ExternalLink({ label, url, hint }: { label: string; url: string; hint?: string }) {
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      accessibilityHint={hint ?? 'Opens in your browser'}
      onPress={() => {
        // If the link can't be opened there is nothing useful to do; stay put.
        Linking.openURL(url).catch(() => {});
      }}
      style={({ pressed }) => [styles.link, pressed && styles.pressed]}
    >
      <Text style={styles.linkText}>{label}</Text>
      <Ionicons name="open-outline" size={16} color={colors.accentText} style={styles.linkIcon} />
    </Pressable>
  );
}

/** A quiet notice box. `tone` adds an icon and a word, so it never relies on colour alone. */
export function Notice({
  tone = 'info',
  title,
  children,
}: {
  tone?: 'info' | 'caution' | 'error';
  title?: string;
  children: React.ReactNode;
}) {
  const icon = tone === 'info' ? 'information-circle-outline' : tone === 'caution' ? 'alert-circle-outline' : 'close-circle-outline';
  return (
    <View
      style={[mutedCard, styles.notice, tone !== 'info' && styles.noticeCaution]}
      accessibilityRole={tone === 'error' ? 'alert' : undefined}
    >
      <Ionicons name={icon} size={20} color={tone === 'error' ? colors.danger : colors.text} style={styles.noticeIcon} />
      <View style={styles.flex}>
        {title ? <Text style={styles.noticeTitle}>{title}</Text> : null}
        {typeof children === 'string' ? <Text style={styles.noticeText}>{children}</Text> : children}
      </View>
    </View>
  );
}

/**
 * YouTube's API rules: wherever YouTube data is offered or shown, show the
 * YouTube name/logo and a link to YouTube's Terms of Service.
 *
 * The logo here is the YouTube glyph from the icon set the app already
 * ships. Before release, check it against YouTube's brand guidelines and
 * swap in the official logo file if they ask for it (see the notes file).
 */
export function YouTubeAttribution({ text }: { text?: string }) {
  return (
    <View style={[mutedCard, styles.youtube]}>
      <View style={styles.youtubeBrand} accessible accessibilityRole="text" accessibilityLabel={YOUTUBE_BRAND_NAME}>
        <Ionicons name="logo-youtube" size={22} color={colors.text} />
        <Text style={styles.youtubeName}>{YOUTUBE_BRAND_NAME}</Text>
      </View>
      {text ? <Text style={styles.noticeText}>{text}</Text> : null}
      <ExternalLink label={YOUTUBE_TERMS_LABEL} url={YOUTUBE_TERMS_URL} />
    </View>
  );
}

/** A plain progress bar. `fraction` is 0..1. */
export function ProgressBar({ fraction, label }: { fraction: number; label: string }) {
  const clamped = Math.max(0, Math.min(1, fraction));
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(clamped * 100) }}
      style={styles.progressTrack}
    >
      <View style={[styles.progressFill, { width: `${Math.round(clamped * 100)}%` }]} />
    </View>
  );
}

export const partStyles = StyleSheet.create({
  card: { ...card, marginBottom: space.md },
  body: { ...type.body },
  caption: { ...type.caption },
  headline: { ...type.headline },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    color: colors.text,
    fontSize: 16,
    padding: space.md,
    minHeight: TOUCH_TARGET,
  },
  gap: { height: space.md },
});

const styles = StyleSheet.create({
  flex: { flex: 1 },
  page: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg, paddingBottom: space.xxl },
  pageTitle: { ...type.title, fontSize: 24, marginBottom: space.sm },
  intro: { ...type.body, color: colors.textMuted, marginBottom: space.lg },
  footer: {
    padding: space.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    backgroundColor: colors.background,
  },
  sectionLabel: { ...type.overline, marginTop: space.lg, marginBottom: space.sm },
  primaryText: { ...type.headline, color: colors.primaryText, textAlign: 'center' },
  secondary: {
    minHeight: TOUCH_TARGET,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    backgroundColor: colors.surface,
  },
  secondaryIcon: { marginRight: space.sm },
  secondaryText: { ...type.headline, textAlign: 'center', flexShrink: 1 },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.6 },
  link: { minHeight: TOUCH_TARGET, flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', paddingVertical: space.sm },
  linkText: { ...type.headline, color: colors.accentText, textDecorationLine: 'underline', flexShrink: 1 },
  linkIcon: { marginLeft: space.xs },
  notice: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: space.md },
  noticeCaution: { backgroundColor: colors.cautionSurface },
  noticeIcon: { marginRight: space.sm, marginTop: 1 },
  noticeTitle: { ...type.headline, marginBottom: space.xs },
  noticeText: { ...type.body },
  youtube: { marginBottom: space.md },
  youtubeBrand: { flexDirection: 'row', alignItems: 'center', marginBottom: space.xs },
  youtubeName: { ...type.headline, marginLeft: space.sm },
  progressTrack: { height: 8, borderRadius: radius.pill, backgroundColor: colors.surfaceMuted, overflow: 'hidden' },
  progressFill: { height: 8, borderRadius: radius.pill, backgroundColor: colors.accentText },
});
