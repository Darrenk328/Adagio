import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors } from '../../theme/colors';
import { card, space, type } from '../../theme/design';
import AppSwitch from '../../components/AppSwitch';
import { FEATURES } from '../../featureFlags';
import { WELLNESS_DISCLAIMER } from '../../safety/copy';
import { ACTIVITIES, ACTIVITY_ORDER, type ActivityId } from '../activity';
import { useActivityProfile } from '../ActivityProfileContext';
import { shownActivities } from '../profile';
import { SupportLine } from './MoodQuestion';
import { ChoiceList } from '../../components/ui/move';
import { CUE_VOLUME_CHOICES, cueVolumeChoice } from '../../cadence/cueVolume';
import { speakCue } from '../../cadence/cueVoice';

/**
 * Settings › Move your way: Simple view, which activities Home shows, and
 * (in builds that have it) the optional mood check-in with the support line.
 */
export default function MoveSettingsSection() {
  const { profile, updateProfile } = useActivityProfile();
  const shown = shownActivities(profile);
  const toggle = (id: ActivityId, on: boolean) => {
    const next = on ? [...new Set([...shown, id])] : shown.filter((x) => x !== id);
    // At least one activity always stays on the list.
    if (next.length === 0) return;
    // Everything ticked is the same as "show everything".
    void updateProfile({ interests: next.length === ACTIVITY_ORDER.length ? [] : ACTIVITY_ORDER.filter((x) => next.includes(x)) });
  };

  return (
    <>
      <Text accessibilityRole="header" style={styles.sectionLabel}>
        Move your way
      </Text>
      <View style={styles.card}>
        <Row label="Simple view" value={profile.simpleView} onChange={(v) => void updateProfile({ simpleView: v })} />
        <Text style={styles.hint}>Very large text and buttons, with one main thing on each screen. Home becomes three buttons.</Text>
      </View>

      <Text accessibilityRole="header" style={styles.sectionLabel}>
        Voice loudness
      </Text>
      <View style={styles.card}>
        <ChoiceList
          label="How loud Adagio speaks"
          options={CUE_VOLUME_CHOICES.map((c) => ({ value: c.value as number, label: c.label }))}
          value={cueVolumeChoice(profile.cueVolume).value as number}
          onChange={(volume) => {
            void updateProfile({ cueVolume: volume });
            // Say a line at the new loudness, so the choice can be heard straight away.
            speakCue('This is how loud Adagio speaks.', { rate: 0.9, volume });
          }}
        />
        <Text style={styles.hint}>This is separate from your music. Your music still goes quieter for a moment while Adagio speaks.</Text>
      </View>

      <Text accessibilityRole="header" style={styles.sectionLabel}>
        Activities on Home
      </Text>
      <View style={styles.card}>
        {ACTIVITY_ORDER.map((id) => (
          <Row key={id} label={ACTIVITIES[id].name} value={shown.includes(id)} onChange={(v) => toggle(id, v)} />
        ))}
        <Text style={styles.hint}>The others stay one tap away under “More activities”.</Text>
      </View>

      {FEATURES.moodCheckIn && (
        <>
          <Text accessibilityRole="header" style={styles.sectionLabel}>
            Mood check-in
          </Text>
          <View style={styles.card}>
            <Row label="Ask how I feel" value={profile.moodCheckIn} onChange={(v) => void updateProfile({ moodCheckIn: v })} />
            <Text style={styles.hint}>
              Before and after a session you can say how you feel, in one tap. It is optional every time, kept on this iPhone only, and Adagio gives no advice from it.
            </Text>
            <SupportLine />
          </View>
        </>
      )}

      <View style={styles.card}>
        <Text style={styles.hint}>{WELLNESS_DISCLAIMER}</Text>
      </View>
    </>
  );
}

function Row({ label, value, onChange }: { label: string; value: boolean; onChange: (next: boolean) => void }) {
  return (
    <View style={styles.row}>
      <Text style={[type.headline, styles.rowLabel]} accessibilityElementsHidden importantForAccessibility="no">
        {label}
      </Text>
      <AppSwitch value={value} onValueChange={onChange} accessibilityLabel={label} />
    </View>
  );
}

const styles = StyleSheet.create({
  sectionLabel: { ...type.overline, marginTop: space.xl, marginBottom: space.sm },
  card: { ...card, gap: space.sm, marginBottom: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md, minHeight: 44 },
  rowLabel: { flex: 1 },
  hint: { ...type.caption, color: colors.textMuted },
});
