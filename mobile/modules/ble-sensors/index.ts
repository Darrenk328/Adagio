import { requireOptionalNativeModule, EventEmitter } from 'expo-modules-core';

// Bluetooth cadence sensors: running footpods (Stryd, Polar Stride, Zwift
// RunPod), bike crank sensors and heart-rate straps.
//
// Thin wrapper over BleSensorsModule.swift, plus a MOCK mode (pure JS, no
// Bluetooth) so the Sensors screen can be built and screenshotted in the
// simulator, which has no Bluetooth radio. Mock mode is OFF by default and
// every mock sensor's name starts with "MOCK".

export type SensorKind = 'run' | 'bike' | 'heartRate';

export type BluetoothState =
  | 'unknown' // not started yet, or still starting up
  | 'resetting'
  | 'unsupported' // e.g. the simulator
  | 'unauthorized' // the runner said no to Bluetooth (Settings › Adagio › Bluetooth)
  | 'poweredOff'
  | 'poweredOn';

export type ConnectionState = 'connecting' | 'connected' | 'disconnected' | 'failed';

export type ScanResultEvent = {
  /** iOS's id for this sensor on this phone. Stable, but different on every phone. */
  id: string;
  name: string;
  /** Signal strength in dBm (closer to 0 = nearer). Absent when iOS doesn't know. */
  rssi?: number;
  /** What the sensor advertises. Can be empty for a sensor that is already connected. */
  kinds: SensorKind[];
};

export type ConnectionStateEvent = {
  id: string;
  state: ConnectionState;
  /** Plain-English reason for disconnected / failed. */
  reason?: string;
};

export type RunningCadenceEvent = {
  id: string;
  /** Steps per minute, both feet (per-foot pods are already doubled). */
  spm: number;
  /** Metres per second, from the pod. */
  speedMps?: number;
  /** Stride length in metres, if the pod sends it. */
  strideM?: number;
  /** True when the pod says the runner is walking. */
  walking: boolean;
};

export type CyclingCadenceEvent = {
  id: string;
  /** Crank turns per minute. 0 while coasting. */
  rpm: number;
  /** True when no crank turn has arrived for about 3 seconds. */
  coasting: boolean;
};

export type HeartRateEvent = { id: string; bpm: number };
export type BatteryEvent = { id: string; percent: number };
export type BluetoothStateEvent = { state: BluetoothState };

export type SensorInfo = {
  id: string;
  name: string;
  state: ConnectionState;
  kinds: SensorKind[];
  /** Remembered sensors reconnect by themselves. */
  remembered: boolean;
};

export type BleSensorsState = {
  bluetooth: BluetoothState;
  scanning: boolean;
  /** Remembered sensors plus anything connecting/connected right now. */
  sensors: SensorInfo[];
};

export type SensorSubscription = { remove: () => void };

type EventMap = {
  onScanResult: ScanResultEvent;
  onConnectionState: ConnectionStateEvent;
  onRunningCadence: RunningCadenceEvent;
  onCyclingCadence: CyclingCadenceEvent;
  onHeartRate: HeartRateEvent;
  onBattery: BatteryEvent;
  onBluetoothState: BluetoothStateEvent;
};
type EventName = keyof EventMap;

// Optional, so importing this file never crashes in a build made before the
// native module was added (or in Jest).
const nativeModule = requireOptionalNativeModule('BleSensors');
const nativeEmitter = nativeModule ? new EventEmitter(nativeModule) : null;

/** False in a build that doesn't contain the native module yet. Mock mode still works. */
export function isAvailable(): boolean {
  return nativeModule != null;
}

// ---------------------------------------------------------------------------
// Listeners. Real events and mock events both go through `listeners`, so the
// UI code is identical in both modes.

const listeners: { [K in EventName]: Set<(event: EventMap[K]) => void> } = {
  onScanResult: new Set(),
  onConnectionState: new Set(),
  onRunningCadence: new Set(),
  onCyclingCadence: new Set(),
  onHeartRate: new Set(),
  onBattery: new Set(),
  onBluetoothState: new Set(),
};
const nativeSubscriptions: Partial<Record<EventName, { remove: () => void }>> = {};

function dispatch<K extends EventName>(name: K, event: EventMap[K]): void {
  // Copy first: a listener may remove itself while we loop.
  [...listeners[name]].forEach((listener) => listener(event));
}

function addListener<K extends EventName>(name: K, listener: (event: EventMap[K]) => void): SensorSubscription {
  listeners[name].add(listener);
  if (nativeEmitter && !nativeSubscriptions[name]) {
    nativeSubscriptions[name] = nativeEmitter.addListener(name, (event: EventMap[K]) => {
      // While mocking, real sensors are ignored so the two can't mix.
      if (!mockMode) dispatch(name, event);
    });
  }
  return {
    remove: () => {
      listeners[name].delete(listener);
      if (listeners[name].size === 0) {
        nativeSubscriptions[name]?.remove();
        delete nativeSubscriptions[name];
      }
    },
  };
}

export function addScanResultListener(listener: (event: ScanResultEvent) => void): SensorSubscription {
  return addListener('onScanResult', listener);
}
export function addConnectionStateListener(listener: (event: ConnectionStateEvent) => void): SensorSubscription {
  return addListener('onConnectionState', listener);
}
export function addRunningCadenceListener(listener: (event: RunningCadenceEvent) => void): SensorSubscription {
  return addListener('onRunningCadence', listener);
}
export function addCyclingCadenceListener(listener: (event: CyclingCadenceEvent) => void): SensorSubscription {
  return addListener('onCyclingCadence', listener);
}
export function addHeartRateListener(listener: (event: HeartRateEvent) => void): SensorSubscription {
  return addListener('onHeartRate', listener);
}
export function addBatteryListener(listener: (event: BatteryEvent) => void): SensorSubscription {
  return addListener('onBattery', listener);
}
export function addBluetoothStateListener(listener: (event: BluetoothStateEvent) => void): SensorSubscription {
  return addListener('onBluetoothState', listener);
}

// ---------------------------------------------------------------------------
// The API.

/**
 * Looks for sensors of the given kinds (default: all). Results arrive through
 * addScanResultListener. The first real call makes iOS show its Bluetooth
 * permission prompt. Scanning uses battery: call stopScan() when the list
 * closes.
 */
export async function startScan(kinds: SensorKind[] = ['run', 'bike', 'heartRate']): Promise<void> {
  if (mockMode) return mock.startScan(kinds);
  return nativeModule?.startScan(kinds);
}

export async function stopScan(): Promise<void> {
  if (mockMode) return mock.stopScan();
  return nativeModule?.stopScan();
}

/**
 * Connects to a sensor and remembers it: from then on it reconnects by
 * itself (after going out of range, and after the app restarts). Progress
 * arrives through addConnectionStateListener. There is no timeout: iOS keeps
 * trying until the sensor shows up or disconnect()/forget() is called.
 */
export async function connect(id: string): Promise<void> {
  if (mockMode) return mock.connect(id);
  return nativeModule?.connect(id);
}

/** Drops the connection. The sensor stays remembered but won't reconnect until connect(id) or the next app launch. */
export async function disconnect(id: string): Promise<void> {
  if (mockMode) return mock.disconnect(id);
  return nativeModule?.disconnect(id);
}

/** Disconnects and forgets the sensor. */
export async function forget(id: string): Promise<void> {
  if (mockMode) return mock.forget(id);
  return nativeModule?.forget(id);
}

/** Bluetooth state plus the remembered/connected sensors. Never shows the permission prompt. */
export async function getState(): Promise<BleSensorsState> {
  if (mockMode) return mock.getState();
  if (!nativeModule) return { bluetooth: 'unsupported', scanning: false, sensors: [] };
  return nativeModule.getState();
}

// ---------------------------------------------------------------------------
// MOCK MODE. Fake sensors made of JavaScript timers. Nothing below talks to
// Bluetooth. For building UI in the simulator only: never switch it on in a
// release build.

let mockMode = false;

/** Turns the fake sensors on or off. OFF by default. Turning it off stops every mock timer. */
export function setMockMode(on: boolean): void {
  if (on === mockMode) return;
  if (!on) mock.reset();
  mockMode = on;
  if (on) dispatch('onBluetoothState', { state: 'poweredOn' });
}

export function isMockMode(): boolean {
  return mockMode;
}

type MockSensor = { id: string; name: string; kind: SensorKind; rssi: number; battery: number };

const MOCK_SENSORS: MockSensor[] = [
  { id: 'MOCK0000-0000-4000-8000-000000000001', name: 'MOCK Stryd', kind: 'run', rssi: -58, battery: 82 },
  { id: 'MOCK0000-0000-4000-8000-000000000002', name: 'MOCK Polar Stride', kind: 'run', rssi: -71, battery: 45 },
  { id: 'MOCK0000-0000-4000-8000-000000000003', name: 'MOCK Crank Sensor', kind: 'bike', rssi: -64, battery: 100 },
  { id: 'MOCK0000-0000-4000-8000-000000000004', name: 'MOCK HR Strap', kind: 'heartRate', rssi: -77, battery: 23 },
];

const mock = (() => {
  let scanTimers: ReturnType<typeof setTimeout>[] = [];
  let scanning = false;
  const states = new Map<string, ConnectionState>();
  const remembered = new Set<string>();
  const timers = new Map<string, ReturnType<typeof setTimeout> | ReturnType<typeof setInterval>>();

  const clearTimer = (id: string) => {
    const timer = timers.get(id);
    if (timer !== undefined) {
      // clearTimeout and clearInterval are interchangeable in JS runtimes.
      clearTimeout(timer as ReturnType<typeof setTimeout>);
      timers.delete(id);
    }
  };

  const setConnection = (id: string, state: ConnectionState, reason?: string) => {
    states.set(id, state);
    dispatch('onConnectionState', reason ? { id, state, reason } : { id, state });
  };

  /** One plausible reading per second. A slow wave plus a little noise looks like a real run. */
  const emitReading = (sensor: MockSensor, tick: number) => {
    const wave = Math.sin(tick / 9);
    const noise = Math.random() - 0.5;
    if (sensor.kind === 'run') {
      const spm = Math.round(172 + wave * 4 + noise * 2);
      const speedMps = Math.round((3.2 + wave * 0.2) * 100) / 100;
      dispatch('onRunningCadence', {
        id: sensor.id,
        spm,
        speedMps,
        strideM: Math.round((speedMps / (spm / 60)) * 100) / 100,
        walking: false,
      });
    } else if (sensor.kind === 'bike') {
      // Coasts for 5 seconds out of every 40.
      const coasting = tick % 40 >= 35;
      dispatch('onCyclingCadence', {
        id: sensor.id,
        rpm: coasting ? 0 : Math.round((88 + wave * 5 + noise * 2) * 10) / 10,
        coasting,
      });
    } else {
      dispatch('onHeartRate', { id: sensor.id, bpm: Math.round(152 + wave * 6 + noise * 2) });
    }
  };

  return {
    async startScan(kinds: SensorKind[]): Promise<void> {
      this.stopScan();
      scanning = true;
      const wanted = kinds.length ? kinds : (['run', 'bike', 'heartRate'] as SensorKind[]);
      MOCK_SENSORS.filter((sensor) => wanted.includes(sensor.kind)).forEach((sensor, index) => {
        scanTimers.push(
          setTimeout(() => {
            dispatch('onScanResult', { id: sensor.id, name: sensor.name, rssi: sensor.rssi, kinds: [sensor.kind] });
          }, 400 + index * 500),
        );
      });
    },

    async stopScan(): Promise<void> {
      scanTimers.forEach((timer) => clearTimeout(timer));
      scanTimers = [];
      scanning = false;
    },

    async connect(id: string): Promise<void> {
      const sensor = MOCK_SENSORS.find((candidate) => candidate.id === id);
      if (!sensor) {
        setConnection(id, 'failed', 'MOCK: unknown sensor');
        return;
      }
      if (states.get(id) === 'connected' || states.get(id) === 'connecting') return;
      remembered.add(id);
      setConnection(id, 'connecting');
      timers.set(
        id,
        setTimeout(() => {
          setConnection(id, 'connected');
          dispatch('onBattery', { id, percent: sensor.battery });
          let tick = 0;
          timers.set(
            id,
            setInterval(() => emitReading(sensor, tick++), 1000),
          );
        }, 800),
      );
    },

    async disconnect(id: string): Promise<void> {
      clearTimer(id);
      const state = states.get(id);
      if (state === 'connected' || state === 'connecting') setConnection(id, 'disconnected', 'Disconnected');
    },

    async forget(id: string): Promise<void> {
      await this.disconnect(id);
      remembered.delete(id);
      states.delete(id);
    },

    async getState(): Promise<BleSensorsState> {
      return {
        bluetooth: 'poweredOn',
        scanning,
        sensors: MOCK_SENSORS.filter((sensor) => remembered.has(sensor.id)).map((sensor) => ({
          id: sensor.id,
          name: sensor.name,
          state: states.get(sensor.id) ?? 'disconnected',
          kinds: [sensor.kind],
          remembered: true,
        })),
      };
    },

    /** Stops every timer and forgets everything (used when mock mode is switched off). */
    reset(): void {
      scanTimers.forEach((timer) => clearTimeout(timer));
      scanTimers = [];
      scanning = false;
      [...timers.keys()].forEach(clearTimer);
      states.clear();
      remembered.clear();
    },
  };
})();
