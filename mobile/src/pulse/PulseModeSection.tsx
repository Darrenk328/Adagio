import React, { useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import AppSwitch from '../components/AppSwitch';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { useTextSize } from '../theme/useTextSize';
import { useSettings } from '../settings/SettingsContext';
import { usePulseSettings, type MetronomeMode, type PulseSettings } from './PulseSettingsContext';
import PulseOnboarding from './PulseOnboarding';
import { card, space, type } from '../theme/design';
import { TimingNudgeControl } from './MetronomeIndicator';
import { DEVICE_LABEL, deviceForSource } from './patterns';

const METRONOME_OPTIONS: { mode: MetronomeMode; label: string }[] = [
  { mode: 'off', label: 'Off' },
  { mode: 'guide', label: 'Guide beats' },
  { mode: 'continuous', label: 'Continuous' },
];

/** Settings › Pulse Mode. Turning it on the first time opens the walkthrough. */
export default function PulseModeSection() {
  const { pulse, updatePulse } = usePulseSettings();
  const { cadenceSource } = useSettings();
  const [showOnboarding, setShowOnboarding] = useState(false);
  // Three options side by side only fit at regular sizes: from the largest
  // regular size (XXXL) up they stack, so "Continuous" never breaks mid-word.
  const { large: stackOptions } = useTextSize();
  const device = deviceForSource(cadenceSource);

  const setEnabled = (enabled: boolean) => {
    void updatePulse({ enabled });
    if (enabled && !pulse.onboardingSeen) setShowOnboarding(true);
  };

  const closeOnboarding = () => {
    setShowOnboarding(false);
    if (!pulse.onboardingSeen) void updatePulse({ onboardingSeen: true });
  };

  return (
    <>
      <Text accessibilityRole="header" style={styles.sectionLabel}>Pulse Mode</Text>
      <View style={styles.card}>
        <ToggleRow
          label="Pulse Mode"
          value={pulse.enabled}
          onChange={setEnabled}
          hint="Feel your cadence: vibration cues and screen colours, no sound needed. Works with or without music."
        />

        {pulse.enabled && (
          <>
            <Text style={styles.where}>
              <Ionicons name={device === 'iphone' ? 'phone-portrait-outline' : 'watch-outline'} size={14} />{' '}
              {device === 'iphone'
                ? 'Cues vibrate on this iPhone while its screen is on, and arrive as notifications while it’s locked.'
                : `Cues vibrate on your ${DEVICE_LABEL[device]} during workouts. If it isn’t connected, this iPhone takes over.`}
            </Text>

            <ToggleRow
              label="Speed up / slow down cues"
              value={pulse.offPaceCues}
              onChange={(v) => updatePulse({ offPaceCues: v })}
            />
            <ToggleRow
              label="Back on target tap"
              value={pulse.backOnTarget}
              onChange={(v) => updatePulse({ backOnTarget: v })}
              hint="One tap when you’re back in range after a cue."
            />

            <Text style={styles.rowLabel}>Metronome</Text>
            <View style={[styles.segmented, stackOptions && styles.stacked]} accessibilityRole="radiogroup">
              {METRONOME_OPTIONS.map((o) => (
                <Pressable
                  key={o.mode}
                  style={[styles.segment, stackOptions && styles.segmentStacked, pulse.metronome === o.mode && styles.segmentActive]}
                  onPress={() => updatePulse({ metronome: o.mode })}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: pulse.metronome === o.mode }}
                >
                  <Text style={[styles.segmentText, pulse.metronome === o.mode && styles.segmentTextActive]}>
                    {o.label}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.hint}>{metronomeHint(pulse, device === 'appleWatch')}</Text>
            {pulse.metronome !== 'off' && (
              <>
                <ToggleRow
                  label="Beat on every step"
                  value={pulse.metronomeEveryStep}
                  onChange={(v) => updatePulse({ metronomeEveryStep: v })}
                  hint="Off: one beat every other step (one foot), which is calmer."
                />
                <ToggleRow
                  label="Beat follows the music"
                  value={pulse.beatFollowsMusic}
                  onChange={(v) => updatePulse({ beatFollowsMusic: v })}
                  hint="On this iPhone, while Adagio plays a song, the beat keeps the song’s tempo instead of your exact target, so the two don’t slide apart."
                />
                <ToggleRow
                  label="Metronome sound (beta)"
                  value={pulse.metronomeSound}
                  onChange={(v) => updatePulse({ metronomeSound: v })}
                  hint="A soft tick on each beat from this iPhone. Unlike vibration, it keeps going with the phone locked."
                />
                <ToggleRow
                  label="Footfall sync (experimental)"
                  value={pulse.beatFootfallSync}
                  onChange={(v) => updatePulse({ beatFootfallSync: v })}
                  hint="Continuous beat on this iPhone only: nudges the beat by up to 3% so it lands on your steps. Carry the phone in a pocket or waistband. The music itself isn’t changed (for that, use My music files)."
                />
                <View style={styles.nudge}>
                  <TimingNudgeControl />
                  <Text style={styles.hint}>
                    During a run, tap the “Metronome on” label to line the beat up by tapping along.
                  </Text>
                </View>
              </>
            )}

            <ToggleRow
              label="Screen colours"
              value={pulse.visuals}
              onChange={(v) => updatePulse({ visuals: v })}
              hint="Blue with ⬆ = speed up, orange with ⬇ = slow down, green ✓ = on target. Never flashes."
            />
            <ToggleRow
              label="Spoken cues too"
              value={pulse.spokenCues}
              onChange={(v) => updatePulse({ spokenCues: v })}
            />
            <ToggleRow
              label="Keep screen on during runs"
              value={pulse.keepScreenOn}
              onChange={(v) => updatePulse({ keepScreenOn: v })}
              hint="For running with only your iPhone: it can vibrate only while the screen is on."
            />
          </>
        )}

        <Pressable accessibilityRole="button" style={styles.button} onPress={() => setShowOnboarding(true)}>
          <Text style={styles.buttonText}>Show me the patterns</Text>
        </Pressable>
      </View>

      <PulseOnboarding visible={showOnboarding} onClose={closeOnboarding} />
    </>
  );
}

function metronomeHint(pulse: PulseSettings, appleWatch: boolean): string {
  switch (pulse.metronome) {
    case 'off':
      return 'A steady beat at your target cadence, if you want one.';
    case 'guide':
      return '8 beats at your target right after each speed up or slow down cue, to lock back in.';
    case 'continuous':
      return appleWatch
        ? 'A beat the whole run. Uses more battery, and Apple Watch pauses heart-rate readings while it vibrates, so your heart-rate data may have gaps.'
        : 'A beat the whole run. Uses more battery.';
  }
}

function ToggleRow({
  label,
  value,
  onChange,
  hint,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
  hint?: string;
}) {
  // At Accessibility sizes the switch goes under its label (as in iOS
  // Settings), so the label gets the full width and wraps between words.
  const { accessibility } = useTextSize();
  return (
    <View style={styles.toggleBlock}>
      <View style={[styles.toggleRow, accessibility && styles.toggleRowStacked]}>
        <Text style={[styles.toggleLabel, accessibility && styles.toggleLabelStacked]}>{label}</Text>
        <AppSwitch
          value={value}
          onValueChange={onChange}
          trackColor={{ true: colors.secondary, false: colors.border }}
          accessibilityLabel={label}
        />
      </View>
      {hint && <Text style={styles.hint}>{hint}</Text>}
    </View>
  );
}

// Matches SettingsScreen's section/card look.
const styles = StyleSheet.create({
  sectionLabel: { ...type.overline, marginTop: space.xl, marginBottom: space.sm },
  card: { ...card },
  where: { fontSize: 13, lineHeight: 18, color: colors.text, marginTop: 4, marginBottom: 4 },
  toggleBlock: { marginTop: 10 },
  nudge: { marginTop: 16 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  toggleLabel: { flex: 1, fontSize: 15, fontWeight: '600', color: colors.text },
  toggleRowStacked: { flexDirection: 'column', alignItems: 'flex-start', gap: 8 },
  toggleLabelStacked: { flex: 0 },
  rowLabel: { fontSize: 15, fontWeight: '600', color: colors.text, marginTop: 16, marginBottom: 8 },
  segmented: { flexDirection: 'row', backgroundColor: colors.border, borderRadius: 10, padding: 4 },
  segment: { flex: 1, paddingVertical: 9, paddingHorizontal: 6, borderRadius: 8, alignItems: 'center' },
  // Stacked (Larger Text): size to the text; flex: 1 in a column collapsed to 0 height.
  segmentStacked: { flex: 0 },
  stacked: { flexDirection: 'column' },
  segmentActive: { backgroundColor: colors.selectedFill },
  segmentText: { fontSize: 13, fontWeight: '600', color: colors.textMuted },
  segmentTextActive: { color: colors.text },
  hint: { fontSize: 12, lineHeight: 17, color: colors.textMuted, marginTop: 4 },
  button: {
    marginTop: 16,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  buttonText: { fontSize: 15, fontWeight: '600', color: colors.text, textAlign: 'center' },
});
