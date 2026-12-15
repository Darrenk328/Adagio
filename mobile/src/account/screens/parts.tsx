/**
 * Small building blocks shared by the account screens, so the five screens
 * look and behave the same: one button, one text box, one error notice.
 */
import React, { useEffect, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, fixed } from '../../theme/colors';
import { card, mutedCard, primaryButton, radius, space, type, TOUCH_TARGET } from '../../theme/design';
import { TITLE_MAX_SCALE } from '../../theme/useTextSize';
import { useAnnounce } from '../../utils/useAnnounce';

/** Page frame: safe area, scrolls, and moves up out of the keyboard's way. */
export function AccountScreenShell({ children, testID }: { children: React.ReactNode; testID?: string }) {
  return (
    <SafeAreaView style={styles.safe} testID={testID}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function ScreenTitle({ children }: { children: string }) {
  return (
    <Text accessibilityRole="header" style={styles.title} maxFontSizeMultiplier={TITLE_MAX_SCALE}>
      {children}
    </Text>
  );
}

export function SectionLabel({ children }: { children: string }) {
  return (
    <Text accessibilityRole="header" style={styles.sectionLabel}>
      {children}
    </Text>
  );
}

export function BodyText({ children, muted }: { children: React.ReactNode; muted?: boolean }) {
  return <Text style={muted ? styles.caption : styles.body}>{children}</Text>;
}

export type AccountButtonKind = 'primary' | 'secondary' | 'apple' | 'danger' | 'dangerOutline';

type AccountButtonProps = {
  label: string;
  onPress: () => void;
  kind?: AccountButtonKind;
  busy?: boolean;
  disabled?: boolean;
  accessibilityHint?: string;
  testID?: string;
};

/** A full-width button. All kinds are the same size, so no choice looks second-class. */
export function AccountButton({ label, onPress, kind = 'primary', busy, disabled, accessibilityHint, testID }: AccountButtonProps) {
  const off = !!disabled || !!busy;
  const textColor =
    kind === 'primary' ? colors.primaryText
    : kind === 'apple' ? colors.background
    : kind === 'danger' ? fixed.white
    : kind === 'dangerOutline' ? colors.danger
    : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: off, busy: !!busy }}
      disabled={off}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [
        styles.button,
        kind === 'primary' && styles.buttonPrimary,
        kind === 'secondary' && styles.buttonSecondary,
        kind === 'apple' && styles.buttonApple,
        kind === 'danger' && styles.buttonDanger,
        kind === 'dangerOutline' && styles.buttonDangerOutline,
        off && styles.buttonOff,
        pressed && styles.pressed,
      ]}
    >
      {busy ? <ActivityIndicator color={textColor} /> : <Text style={[styles.buttonText, { color: textColor }]}>{label}</Text>}
    </Pressable>
  );
}

/** A quiet text-only button for "Forgot password?" style links. */
export function LinkButton({ label, onPress, accessibilityHint, role = 'button' }: { label: string; onPress: () => void; accessibilityHint?: string; role?: 'button' | 'link' }) {
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => [styles.link, pressed && styles.pressed]}
    >
      <Text style={styles.linkText}>{label}</Text>
    </Pressable>
  );
}

type AccountFieldProps = {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  /** Shown under the box and read out with the label. */
  problem?: string | null;
  /** A password box: hidden text plus a Show / Hide button. */
  secure?: boolean;
  inputRef?: React.Ref<TextInput>;
} & Pick<
  TextInputProps,
  'keyboardType' | 'textContentType' | 'autoComplete' | 'returnKeyType' | 'onSubmitEditing' | 'editable' | 'maxLength' | 'placeholder' | 'autoCapitalize' | 'onBlur'
>;

export function AccountField({ label, value, onChangeText, problem, secure, inputRef, ...input }: AccountFieldProps) {
  const [shown, setShown] = useState(false);
  // A problem that appears under the box is silent on iOS unless announced.
  useAnnounce(problem ? `${label}. ${problem}` : null);
  return (
    <View style={styles.field}>
      {/* The text box carries the label and the problem, so VoiceOver skips the visible copies. */}
      <Text style={styles.fieldLabel} accessibilityElementsHidden importantForAccessibility="no">
        {label}
      </Text>
      <View style={[styles.inputRow, problem ? styles.inputRowProblem : null]}>
        <TextInput
          ref={inputRef}
          accessibilityLabel={problem ? `${label}. ${problem}` : label}
          style={styles.input}
          value={value}
          onChangeText={onChangeText}
          secureTextEntry={!!secure && !shown}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          placeholderTextColor={colors.textMuted}
          {...input}
        />
        {secure ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={shown ? 'Hide password' : 'Show password'}
            onPress={() => setShown((s) => !s)}
            hitSlop={8}
            style={({ pressed }) => [styles.showButton, pressed && styles.pressed]}
          >
            <Text style={styles.showText}>{shown ? 'Hide' : 'Show'}</Text>
          </Pressable>
        ) : null}
      </View>
      {problem ? (
        <Text style={styles.fieldProblem} accessibilityElementsHidden importantForAccessibility="no">
          {problem}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * An error box. It is an "alert" for VoiceOver and is also announced the
 * moment it appears, so nobody has to go looking for what went wrong. The
 * word "Problem" means it does not rely on the red colour.
 */
export function ErrorNotice({ message }: { message: string | null | undefined }) {
  useEffect(() => {
    if (message) AccessibilityInfo.announceForAccessibility(`Problem: ${message}`);
  }, [message]);
  if (!message) return null;
  return (
    <View accessibilityRole="alert" accessibilityLiveRegion="assertive" style={styles.errorBox}>
      <Text style={styles.errorTitle}>Problem</Text>
      <Text style={styles.body}>{message}</Text>
    </View>
  );
}

/** A calm notice (success, information). Also announced when it appears. */
export function InfoNotice({ title, message, announce = true }: { title?: string; message: string; announce?: boolean }) {
  useEffect(() => {
    if (announce) AccessibilityInfo.announceForAccessibility(title ? `${title}. ${message}` : message);
  }, [announce, title, message]);
  return (
    <View accessibilityLiveRegion="polite" style={styles.infoBox}>
      {title ? <Text style={styles.infoTitle}>{title}</Text> : null}
      <Text style={styles.body}>{message}</Text>
    </View>
  );
}

/** Shown when the build has no real account backend configured. */
export function NotConfiguredNotice() {
  return (
    <InfoNotice
      announce={false}
      title="Accounts aren't set up yet"
      message="You can keep using Adagio without one. Everything is saved on this iPhone."
    />
  );
}

/** Shown whenever the MOCK backend is in use, so nobody thinks it is real. */
export function MockBackendNotice() {
  return (
    <InfoNotice
      announce={false}
      title="Demo accounts"
      message="This build keeps accounts on this iPhone only. Nothing is sent anywhere, no emails are sent, and nothing syncs yet."
    />
  );
}

export function Card({ children }: { children: React.ReactNode }) {
  return <View style={styles.card}>{children}</View>;
}

export function Gap({ size = space.lg }: { size?: number }) {
  return <View style={{ height: size }} />;
}

/** Full-screen spinner for the 'loading' state. */
export function LoadingView({ label = 'Loading' }: { label?: string }) {
  return (
    <View style={styles.loading} accessible accessibilityRole="progressbar" accessibilityLabel={label}>
      <ActivityIndicator color={colors.text} />
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  content: { flexGrow: 1, padding: space.xl, gap: space.md },
  title: { ...type.display, marginBottom: space.xs },
  sectionLabel: { ...type.overline, marginTop: space.md },
  body: { ...type.body },
  caption: { ...type.caption },

  button: {
    minHeight: Math.max(52, TOUCH_TARGET),
    paddingVertical: space.md,
    paddingHorizontal: space.xl,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'stretch',
  },
  buttonPrimary: { ...primaryButton, alignSelf: 'stretch' },
  buttonSecondary: { backgroundColor: colors.surface, borderWidth: 1.5, borderColor: colors.text },
  buttonApple: { backgroundColor: colors.text },
  buttonDanger: { backgroundColor: fixed.dangerFill },
  buttonDangerOutline: { backgroundColor: colors.surface, borderWidth: 1.5, borderColor: colors.danger },
  buttonOff: { opacity: 0.5 },
  buttonText: { ...type.headline, textAlign: 'center' },
  pressed: { opacity: 0.6 },

  link: { minHeight: TOUCH_TARGET, justifyContent: 'center', alignSelf: 'center', paddingHorizontal: space.sm },
  linkText: { ...type.headline, textDecorationLine: 'underline', textAlign: 'center' },

  field: { gap: space.xs },
  fieldLabel: { ...type.headline },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
  },
  inputRowProblem: { borderColor: colors.danger, borderWidth: 2 },
  input: { ...type.body, flex: 1, minHeight: TOUCH_TARGET + 4, paddingHorizontal: space.md, paddingVertical: space.sm },
  showButton: { minHeight: TOUCH_TARGET, minWidth: TOUCH_TARGET, justifyContent: 'center', paddingHorizontal: space.md },
  showText: { ...type.headline },
  fieldProblem: { ...type.caption, color: colors.danger },

  errorBox: { ...mutedCard, backgroundColor: colors.cautionSurface, borderLeftWidth: 4, borderLeftColor: colors.danger, gap: space.xs },
  errorTitle: { ...type.headline, color: colors.danger },
  infoBox: { ...mutedCard, gap: space.xs },
  infoTitle: { ...type.headline },
  card: { ...card, gap: space.md },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background },
});
