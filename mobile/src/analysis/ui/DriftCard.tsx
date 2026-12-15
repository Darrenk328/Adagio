import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../../theme/colors';
import { card, space, type } from '../../theme/design';
import { useTextSize } from '../../theme/useTextSize';
import { signed, spokenUnitFor } from '../format';
import { DRIFT_MIN_MOVING_SEC, type Drift } from '../runAnalysis';

type Props = {
  drift: Drift;
  /** "spm" / "rpm" */
  unitLabel: string;
  /** "steps per minute": what VoiceOver says instead. Worked out from the short unit when left out. */
  spokenUnit?: string;
};

type IconName = React.ComponentProps<typeof Ionicons>['name'];

const THIRDS = ['First third', 'Middle', 'Last third'];

/**
 * Words and an arrow for the drift. Exported so the same sentence can be
 * reused. `text` is for the screen; `spoken` is the same sentence with the
 * unit in full, for VoiceOver.
 */
export function driftWords(drift: Drift, unitLabel: string, spokenUnit = spokenUnitFor(unitLabel)): { icon: IconName; text: string; spoken: string } {
  const slope = drift.slopePer10Min;
  if (!drift.confident || slope == null) {
    const text = `Not enough steady data to say how your cadence changed. This needs about ${Math.round(DRIFT_MIN_MOVING_SEC / 60)} minutes of moving.`;
    return { icon: 'help-circle-outline', text, spoken: text };
  }
  const vs = drift.relativeToTarget ? ' compared with your targets' : '';
  const sentence = (lead: string, unit: string) => `${lead}: about ${Math.abs(slope).toFixed(1)} ${unit} every 10 minutes${vs}.`;
  if (drift.direction === 'falling') return { icon: 'arrow-down', text: sentence('Falling', unitLabel), spoken: sentence('Falling', spokenUnit) };
  if (drift.direction === 'rising') return { icon: 'arrow-up', text: sentence('Rising', unitLabel), spoken: sentence('Rising', spokenUnit) };
  const steady = `Steady from start to finish${vs}.`;
  return { icon: 'arrow-forward', text: steady, spoken: steady };
}

/**
 * How cadence changed over the run: the average for the first, middle and
 * last third, plus an arrow and a sentence. The arrow always comes with
 * words, so it is never the only clue.
 */
export default function DriftCard({ drift, unitLabel, spokenUnit = spokenUnitFor(unitLabel) }: Props) {
  const { accessibility } = useTextSize();
  const words = driftWords(drift, unitLabel, spokenUnit);
  const show = (v: number | null) => (v == null ? '–' : drift.relativeToTarget ? signed(v, 1) : String(Math.round(v)));
  const spokenThirds = THIRDS.map((name, i) => {
    const v = drift.thirds[i];
    if (v == null) return `${name}: no data`;
    return drift.relativeToTarget ? `${name}: ${signed(v, 1)} ${spokenUnit} against target` : `${name}: ${Math.round(v)} ${spokenUnit}`;
  }).join('. ');

  return (
    <View style={styles.card} accessible accessibilityLabel={`Cadence through the workout. ${spokenThirds}. ${words.spoken}`}>
      <View style={[styles.thirds, accessibility && styles.thirdsStacked]}>
        {THIRDS.map((name, i) => (
          <View key={name} style={[styles.third, accessibility && styles.thirdStacked]}>
            <Text style={styles.thirdLabel}>{name}</Text>
            <Text style={styles.thirdValue}>{show(drift.thirds[i])}</Text>
          </View>
        ))}
      </View>
      {drift.relativeToTarget && <Text style={styles.note}>Numbers are {unitLabel} above or below each interval's target.</Text>}
      <View style={styles.wordsRow}>
        <Ionicons name={words.icon} size={20} color={colors.text} />
        <Text style={styles.words}>{words.text}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { ...card },
  thirds: { flexDirection: 'row' },
  thirdsStacked: { flexDirection: 'column' },
  third: { flex: 1 },
  thirdStacked: { marginBottom: space.sm },
  thirdLabel: { ...type.overline },
  thirdValue: { ...type.title, ...type.number, fontSize: 24 },
  note: { ...type.caption, marginTop: space.xs },
  wordsRow: { flexDirection: 'row', alignItems: 'flex-start', marginTop: space.md },
  words: { ...type.body, flex: 1, marginLeft: space.sm },
});
