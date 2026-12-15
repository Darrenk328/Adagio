import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { card, mutedCard, radius, space, type } from '../theme/design';
import { useTextSize } from '../theme/useTextSize';
import { spokenCadence } from '../sport/sport';
import { announce } from '../utils/useAnnounce';
import * as BleSensors from '../../modules/ble-sensors';
import type { BluetoothState, ConnectionState, SensorKind } from '../../modules/ble-sensors';

// Development only: made-up sensors, because the simulator has no Bluetooth.
if (__DEV__ && process.env.EXPO_PUBLIC_DEMO_SENSORS === '1') BleSensors.setMockMode(true);

type Row = {
  id: string;
  name: string;
  kinds: SensorKind[];
  state: ConnectionState | 'found';
  remembered: boolean;
  rssi?: number;
  /** Latest reading, as text ("172 spm"). */
  reading?: string;
  /** The same reading in full words for VoiceOver ("172 steps per minute"). */
  spokenReading?: string;
  battery?: number;
};

const KIND_LABEL: Record<SensorKind, string> = { run: 'Running footpod', bike: 'Bike cadence', heartRate: 'Heart rate' };
const SCAN_SECONDS = 12;

const BLUETOOTH_PROBLEM: Partial<Record<BluetoothState, string>> = {
  poweredOff: 'Bluetooth is off. Turn it on in Control Centre or iPhone Settings.',
  unauthorized: 'Adagio isn’t allowed to use Bluetooth. Turn it on in iPhone Settings › Adagio › Bluetooth.',
  unsupported: 'This device has no Bluetooth (the simulator doesn’t).',
};

function signalWords(rssi?: number) {
  if (rssi == null) return null;
  return rssi > -60 ? 'strong signal' : rssi > -75 ? 'good signal' : 'weak signal';
}

/**
 * Pair a Bluetooth cadence sensor: a running footpod (Stryd, Polar Stride,
 * Zwift RunPod and others that speak the standard profile) or a bike crank
 * sensor. Shown in Settings when the cadence source is "Bluetooth sensor".
 */
export default function SensorsPanel({ kinds = ['run', 'bike', 'heartRate'] }: { kinds?: SensorKind[] }) {
  const { accessibility } = useTextSize();
  const [rows, setRows] = useState<Row[]>([]);
  const [bluetooth, setBluetooth] = useState<BluetoothState>('unknown');
  const [scanning, setScanning] = useState(false);
  const scanTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // What VoiceOver has already been told about each sensor (its last state).
  const spokenStates = useRef(new Map<string, Row['state']>());
  const rowsRef = useRef<Row[]>([]);
  rowsRef.current = rows;

  // VoiceOver: say when a sensor is found, connects or drops. Readings also
  // change `rows` (about once a second), so only a change of state speaks.
  useEffect(() => {
    const known = spokenStates.current;
    for (const row of rows) {
      const before = known.get(row.id);
      if (before === row.state) continue;
      known.set(row.id, row.state);
      if (row.state === 'found') announce(`Found ${row.name}.`);
      else if (row.state === 'connected') announce(`${row.name} connected.`);
      else if (before === 'connected') announce(`${row.name} disconnected.`);
    }
    for (const id of [...known.keys()]) {
      if (!rows.some((r) => r.id === id)) known.delete(id);
    }
  }, [rows]);
  const available = BleSensors.isAvailable() || BleSensors.isMockMode();

  const patch = useCallback((id: string, change: Partial<Row>, create?: Omit<Row, 'id'>) => {
    setRows((list) => {
      const existing = list.find((r) => r.id === id);
      if (existing) return list.map((r) => (r.id === id ? { ...r, ...change } : r));
      return create ? [...list, { id, ...create, ...change }] : list;
    });
  }, []);

  useEffect(() => {
    if (!available) return;
    // Asking for the state never shows the Bluetooth permission prompt.
    BleSensors.getState()
      .then((state) => {
        setBluetooth(state.bluetooth);
        // Already-known sensors are not news: don't announce them on opening.
        state.sensors.forEach((s) => spokenStates.current.set(s.id, s.state));
        setRows(state.sensors.map((s) => ({ id: s.id, name: s.name, kinds: s.kinds, state: s.state, remembered: s.remembered })));
      })
      .catch(() => {});
    const subs = [
      BleSensors.addBluetoothStateListener((e) => setBluetooth(e.state)),
      BleSensors.addScanResultListener((e) =>
        patch(e.id, { rssi: e.rssi, name: e.name, ...(e.kinds.length ? { kinds: e.kinds } : {}) }, { name: e.name, kinds: e.kinds, state: 'found', remembered: false }),
      ),
      BleSensors.addConnectionStateListener((e) => {
        patch(e.id, { state: e.state, ...(e.state === 'connected' ? { remembered: true } : { reading: undefined, spokenReading: undefined }) });
        if (e.state === 'failed') {
          Alert.alert(
            'Couldn’t connect',
            (e.reason ? `${e.reason}\n\n` : '') +
              'Most sensors allow only one Bluetooth connection. Close other apps that use it (Zwift, the Stryd app) and check your watch isn’t connected to it.',
          );
        }
      }),
      BleSensors.addRunningCadenceListener((e) =>
        patch(e.id, {
          reading: `${Math.round(e.spm)} spm${e.walking ? ' (walking)' : ''}`,
          spokenReading: `${spokenCadence('run', e.spm)}${e.walking ? ', walking' : ''}`,
        }),
      ),
      BleSensors.addCyclingCadenceListener((e) =>
        patch(e.id, {
          reading: e.coasting ? 'coasting' : `${Math.round(e.rpm)} rpm`,
          spokenReading: e.coasting ? 'coasting' : spokenCadence('bike', e.rpm),
        }),
      ),
      BleSensors.addHeartRateListener((e) => patch(e.id, { reading: `${e.bpm} bpm`, spokenReading: `${e.bpm} beats per minute` })),
      BleSensors.addBatteryListener((e) => patch(e.id, { battery: e.percent })),
    ];
    return () => {
      subs.forEach((s) => s.remove());
      if (scanTimer.current) clearTimeout(scanTimer.current);
      BleSensors.stopScan().catch(() => {});
    };
  }, [available, patch]);

  const scan = () => {
    setScanning(true);
    // Drop sensors that were only "found" last time; keep remembered ones.
    setRows((list) => list.filter((r) => r.remembered || r.state === 'connected' || r.state === 'connecting'));
    BleSensors.startScan(kinds).catch(() => setScanning(false));
    if (scanTimer.current) clearTimeout(scanTimer.current);
    scanTimer.current = setTimeout(() => {
      BleSensors.stopScan().catch(() => {});
      setScanning(false);
      const found = rowsRef.current.filter((r) => r.state === 'found').length;
      announce(found === 0 ? 'Search finished. No new sensors found.' : `Search finished. ${found} ${found === 1 ? 'sensor' : 'sensors'} found.`);
    }, SCAN_SECONDS * 1000);
  };

  const forget = (row: Row) => {
    Alert.alert(`Forget ${row.name}?`, 'Adagio stops connecting to it. You can pair it again any time.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Forget',
        style: 'destructive',
        onPress: () => {
          BleSensors.forget(row.id).catch(() => {});
          setRows((list) => list.filter((r) => r.id !== row.id));
        },
      },
    ]);
  };

  if (!available) {
    return (
      <View style={styles.notice}>
        <Text style={type.body}>This build doesn’t include Bluetooth sensors yet.</Text>
      </View>
    );
  }

  const problem = BLUETOOTH_PROBLEM[bluetooth];

  return (
    <View style={styles.panel}>
      {BleSensors.isMockMode() && (
        <View style={styles.notice}>
          <Text style={type.caption}>Demo sensors (development build). These are not real devices.</Text>
        </View>
      )}
      {problem && (
        <View style={styles.notice} accessibilityRole="alert">
          <Text style={type.body}>{problem}</Text>
          {bluetooth === 'unauthorized' && (
            <Pressable accessibilityRole="link" onPress={() => void Linking.openSettings()} style={styles.link}>
              <Text style={styles.linkText}>Open iPhone Settings</Text>
            </Pressable>
          )}
        </View>
      )}

      {rows.length === 0 && !scanning && (
        <Text style={type.caption}>
          No sensor paired yet. Wake your sensor (shake a footpod, spin the cranks), keep it close, then search.
        </Text>
      )}

      {rows.map((row) => {
        const connected = row.state === 'connected';
        const busy = row.state === 'connecting';
        const stateText = connected
          ? 'Connected'
          : busy
            ? 'Connecting…'
            : row.state === 'found'
              ? 'Found'
              : row.remembered
                ? 'Not connected. It reconnects by itself when it’s awake and near.'
                : 'Not connected';
        const details = [
          row.kinds.map((k) => KIND_LABEL[k]).join(', ') || null,
          connected ? row.reading ?? null : signalWords(row.rssi),
          row.battery != null ? `battery ${row.battery}%` : null,
        ].filter(Boolean);
        // VoiceOver hears the units in full and "percent", not "s p m".
        const spokenDetails = [
          row.kinds.map((k) => KIND_LABEL[k]).join(', ') || null,
          connected ? row.spokenReading ?? row.reading ?? null : signalWords(row.rssi),
          row.battery != null ? `battery ${row.battery} percent` : null,
        ].filter(Boolean);
        return (
          <View key={row.id} style={[styles.row, accessibility && styles.stacked]}>
            <View style={styles.rowText} accessible accessibilityLabel={`${row.name}. ${stateText}. ${spokenDetails.join(', ')}`}>
              <View style={styles.nameLine}>
                <Ionicons name={connected ? 'bluetooth' : 'bluetooth-outline'} size={18} color={connected ? colors.success : colors.textMuted} />
                <Text style={[type.headline, styles.name]}>{row.name}</Text>
              </View>
              <Text style={[type.caption, styles.state]}>{stateText}</Text>
              {details.length > 0 && <Text style={type.caption}>{details.join(' · ')}</Text>}
            </View>
            <View style={styles.actions}>
              {busy ? (
                <ActivityIndicator color={colors.textMuted} />
              ) : connected ? (
                <SmallButton label="Disconnect" spoken={`Disconnect ${row.name}`} onPress={() => void BleSensors.disconnect(row.id).catch(() => {})} />
              ) : (
                <SmallButton label="Connect" spoken={`Connect ${row.name}`} primary onPress={() => void BleSensors.connect(row.id).catch(() => {})} />
              )}
              {row.remembered && !busy && <SmallButton label="Forget" spoken={`Forget ${row.name}`} onPress={() => forget(row)} />}
            </View>
          </View>
        );
      })}

      <Pressable
        accessibilityRole="button"
        accessibilityState={{ busy: scanning, disabled: scanning || !!problem }}
        disabled={scanning || !!problem}
        onPress={scan}
        style={({ pressed }) => [styles.scanButton, (scanning || !!problem) && styles.dim, pressed && styles.dim]}
      >
        {scanning ? <ActivityIndicator color={colors.text} /> : <Ionicons name="search" size={18} color={colors.text} />}
        <Text style={type.headline}>{scanning ? 'Searching…' : 'Search for sensors'}</Text>
      </Pressable>
      <Text style={type.caption}>
        Works with footpods and crank sensors that use the standard Bluetooth profiles (Stryd, Polar Stride, Zwift RunPod
        and others). Most allow one connection at a time, so close other apps that use the sensor. Not supported: the
        COROS POD 2 and sensors that only use ANT+.
      </Text>
    </View>
  );
}

function SmallButton({ label, spoken, primary, onPress }: { label: string; spoken: string; primary?: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={spoken}
      onPress={onPress}
      style={({ pressed }) => [styles.smallButton, primary && styles.smallButtonPrimary, pressed && styles.dim]}
    >
      <Text style={[styles.smallButtonText, primary && styles.smallButtonTextPrimary]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  panel: { gap: space.md, marginTop: space.md },
  notice: { ...mutedCard, gap: space.sm },
  link: { minHeight: 44, justifyContent: 'center' },
  linkText: { ...type.headline, color: colors.accentText, textDecorationLine: 'underline' },
  row: { ...card, flexDirection: 'row', alignItems: 'center', gap: space.md },
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { flexShrink: 1 },
  state: { color: colors.text },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  smallButton: {
    minHeight: 44,
    paddingHorizontal: space.md,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallButtonPrimary: { backgroundColor: colors.secondary, borderColor: colors.secondary },
  smallButtonText: { fontSize: 14, fontWeight: '600', color: colors.text },
  smallButtonTextPrimary: { color: colors.primaryText },
  scanButton: { ...card, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, minHeight: 48, paddingVertical: space.md },
  dim: { opacity: 0.6 },
});
