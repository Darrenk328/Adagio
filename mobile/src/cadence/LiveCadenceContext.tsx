import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { useSettings } from '../settings/SettingsContext';
import * as GarminCadence from '../../modules/garmin-cadence';
import type {
  ConnectionStatus,
  ConnectionStatusEvent,
  CadenceEvent,
  GarminWatchAppStatus,
} from '../../modules/garmin-cadence';
import * as HealthKitCadence from '../../modules/healthkit-cadence';
import * as BleSensors from '../../modules/ble-sensors';
import type {
  StatusEvent as HealthKitStatusEvent,
  TargetPaceOptions,
  WatchStatus,
  WatchPulseConfig,
} from '../../modules/healthkit-cadence';

export type { WatchPulseConfig };

/**
 * The phone's beat grid, on the wall clock both devices share: a beat lands
 * at `anchorEpochMs`, then every `periodMs`. `nudgeMs` is the runner's Timing nudge.
 */
export type WatchPulseBeat = { periodMs: number; anchorEpochMs: number; nudgeMs: number };

// The one thing any live-cadence consumer (voice nudges today,
// potentially the matching engine later) should ever read from — see
// SettingsContext's cadenceSource. Adding a future source means changing
// this file's internals only; no existing consumer needs to change.
//
// HealthKit's own 'tracking' status is normalized to 'ready' here so
// useCadenceNudges's `connectionStatus === 'ready'` gate (written for
// Garmin) keeps working unchanged for either source — see below.

type LiveCadenceStatus = ConnectionStatus | 'idle' | 'stopped' | 'error' | 'unavailable';

type LiveCadenceState = {
  /** 'idle' until a source is selected and connected/tracking. */
  connectionStatus: LiveCadenceStatus;
  /** Garmin-only — always null for 'healthkit'/'appleWatch' (no paired device to name). */
  deviceName: string | null;
  /** Only ever non-null once connectionStatus is 'ready'. */
  currentCadence: number | null;
  /** Counts every cadence reading, so consumers that need each reading
   * (coaching cues) still see a runner holding a steady, unchanged number. */
  cadenceReadings: number;
  /** The Adagio app is actually running on the watch: Garmin = its messages
   * arrived in the last 10 s (it sends every 3 s); Apple Watch = the
   * mirrored session is live. NOT the same as connectionStatus 'ready',
   * which for Garmin only means the watch is connected over Bluetooth. */
  watchAppRunning: boolean;
  /** Apple Watch only — cumulative steps this workout; null for other sources. */
  currentSteps: number | null;
  /** Apple Watch / Garmin — most recent running speed in m/s; null when not
   * moving or for other sources. Consumers convert to pace in the unit
   * the runner chose. */
  currentSpeedMps: number | null;
  /** Watch-recorded distance so far, metres: Garmin (Activity.Info
   * .elapsedDistance) or Apple Watch (its workout builder). null otherwise. */
  currentDistanceMeters: number | null;
  /** No-op when cadenceSource isn't 'garmin'. */
  findDevice: () => void;
  /** No-op unless cadenceSource is 'healthkit' or 'appleWatch'. Shows
   * HealthKit's system permission prompt — call once, e.g. from Settings. */
  requestHealthAccess: () => Promise<void>;
  /** No-op when cadenceSource isn't 'healthkit'. Call when a workout
   * begins — HealthKit's session is workout-scoped, unlike Garmin's
   * ambient BLE connection, so there's no equivalent of findDevice()
   * that makes sense to trigger from the Settings screen alone.
   * 'appleWatch' never needs this: a real Watch controls when its own
   * mirrored session starts and stops, not the phone. */
  startTracking: () => Promise<void>;
  /** No-op when cadenceSource isn't 'healthkit' — see startTracking. */
  stopTracking: () => Promise<void>;
  /** 'appleWatch' / 'garmin': pushes the current target to the watch so it can
   * show live-vs-target on its own screen. Call with null when the
   * workout ends. No-op for other sources. */
  setTargetCadence: (target: number | null, tolerance: number, options?: TargetPaceOptions) => Promise<void>;
  /** 'garmin' only: whether a watch is remembered and has the Adagio
   * Connect IQ app; null until checked or for other sources. */
  garminStatus: GarminWatchAppStatus | null;
  /** 'garmin' only: asks the watch to open the Adagio app (which starts
   * its recording session). Resolves to the raw result plus a
   * human-readable problem description (null when the prompt was shown). */
  openGarminApp: () => Promise<{ result: GarminCadence.OpenWatchAppResult | 'none'; problem: string | null }>;
  /** 'appleWatch' only: paired / app-installed flags, refreshed by
   * reconnectWatch(); null until first checked or for other sources. */
  watchStatus: WatchStatus | null;
  /** 'appleWatch' only: launches the Adagio Watch app into a workout so
   * the runner doesn't have to start it on the wrist. Rejects when the
   * Watch can't be reached. No-op for other sources. */
  startWatchWorkout: () => Promise<void>;
  /** 'appleWatch' only: re-arms listening for a Watch session and
   * refreshes watchStatus. Settings' Reconnect button. */
  reconnectWatch: () => Promise<void>;
  /** 'appleWatch' / 'garmin': Pulse Mode settings for the watch. Remembered
   * natively and re-sent with every target update. No-op for other sources. */
  /** Heart rate in beats per minute from a paired Bluetooth strap (any cadence
   * source), or null when none is connected or it has gone quiet. */
  currentHeartRate: number | null;
  /** Goes up by one with every heart-rate reading, so an unchanged value still counts. */
  heartRateReadings: number;
  setPulseConfig: (config: WatchPulseConfig) => Promise<void>;
  /** 'appleWatch': the phone's beat grid for the Watch's metronome to
   * follow (so its taps keep time with the phone's music), or null to let
   * the Watch run its own beat at the target cadence. Sent with the Pulse
   * settings. No-op for other sources (a Garmin keeps its own beat). */
  setPulseBeat: (beat: WatchPulseBeat | null) => Promise<void>;
  /** 'appleWatch' / 'garmin': one cue for the watch to vibrate. Only
   * reaches it while connectionStatus is 'ready' (a workout is running
   * on the watch). No-op for other sources. */
  sendPulseCue: (cue: string) => Promise<void>;
  /** Ends the workout on whichever source owns one: stops the iPhone-owned
   * HealthKit session, or asks a mirrored Apple Watch session to end.
   * For Garmin, tells the watch app to save its recording and close. No-op for none. */
  endWorkout: () => Promise<void>;
};

const LiveCadenceContext = createContext<LiveCadenceState | undefined>(undefined);

export function LiveCadenceProvider({ children }: { children: React.ReactNode }) {
  const { cadenceSource } = useSettings();
  const [connectionStatus, setConnectionStatus] = useState<LiveCadenceStatus>('idle');
  const [deviceName, setDeviceName] = useState<string | null>(null);
  const [currentCadence, setCurrentCadence] = useState<number | null>(null);
  const [cadenceReadings, setCadenceReadings] = useState(0);
  const [garminAppRunning, setGarminAppRunning] = useState(false);
  const garminLastMessageAtRef = useRef(0);
  const [currentSteps, setCurrentSteps] = useState<number | null>(null);
  const [currentSpeedMps, setCurrentSpeedMps] = useState<number | null>(null);
  const [currentDistanceMeters, setCurrentDistanceMeters] = useState<number | null>(null);
  const [watchStatus, setWatchStatus] = useState<WatchStatus | null>(null);
  const [garminStatus, setGarminStatus] = useState<GarminWatchAppStatus | null>(null);

  // Heart rate comes from a Bluetooth chest strap or armband paired on the
  // Sensors panel, whatever the cadence source is. A reading older than 10
  // seconds is dropped rather than shown as current.
  const [currentHeartRate, setCurrentHeartRate] = useState<number | null>(null);
  const [heartRateReadings, setHeartRateReadings] = useState(0);
  useEffect(() => {
    let stale: ReturnType<typeof setTimeout> | null = null;
    const sub = BleSensors.addHeartRateListener((event) => {
      if (!(event.bpm >= 30 && event.bpm <= 240)) return;
      setCurrentHeartRate(event.bpm);
      setHeartRateReadings((n) => n + 1);
      if (stale) clearTimeout(stale);
      stale = setTimeout(() => setCurrentHeartRate(null), 10_000);
    });
    return () => {
      sub.remove();
      if (stale) clearTimeout(stale);
    };
  }, []);

  useEffect(() => {
    if (cadenceSource === 'garmin') {
      const statusSub = GarminCadence.addConnectionStatusListener((event: ConnectionStatusEvent) => {
        setConnectionStatus(event.status);
        if (event.deviceName) setDeviceName(event.deviceName);
        // Only "ready" means messages are actually being listened for —
        // clear any stale cadence number for every other status so the UI
        // never shows a number that's no longer being updated.
        if (event.status !== 'ready') {
          setCurrentCadence(null);
          setCurrentSpeedMps(null);
          setCurrentDistanceMeters(null);
        }
      });

      const markAppRunning = () => {
        garminLastMessageAtRef.current = Date.now();
        setGarminAppRunning(true);
      };
      const watchEventSub = GarminCadence.addWatchEventListener((e) => {
        if (e.event === 'started') markAppRunning();
        else if (e.event === 'ended') {
          garminLastMessageAtRef.current = 0;
          setGarminAppRunning(false);
        }
      });
      // No message for 10 s (it sends every 3 s) = the watch app closed.
      const staleTimer = setInterval(() => {
        if (Date.now() - garminLastMessageAtRef.current > 10_000) setGarminAppRunning(false);
      }, 2_000);

      const cadenceSub = GarminCadence.addCadenceListener((event: CadenceEvent) => {
        // Data arriving is proof the link is up, whatever the last status
        // event said — keeps the UI from sitting on "Connecting…". The watch
        // sends even before it has a cadence (standing still).
        markAppRunning();
        setConnectionStatus('ready');
        if (event.cadence != null) {
          setCurrentCadence(event.cadence);
          setCadenceReadings((n) => n + 1);
        }
        if (event.speedMps != null) setCurrentSpeedMps(event.speedMps);
        if (event.distanceMeters != null) setCurrentDistanceMeters(event.distanceMeters);
      });

      return () => {
        statusSub.remove();
        cadenceSub.remove();
        watchEventSub.remove();
        clearInterval(staleTimer);
        setGarminAppRunning(false);
      };
    }

    if (cadenceSource === 'healthkit' || cadenceSource === 'appleWatch') {
      // Same native module, same events, for both — 'appleWatch' just
      // never calls start()/stop() on it (see below): the Watch app
      // controls when a mirrored session begins and ends, not the phone.
      const statusSub = HealthKitCadence.addStatusListener((event: HealthKitStatusEvent) => {
        // 'tracking' -> 'ready': see the module-level note on why.
        const normalized = event.status === 'tracking' ? 'ready' : event.status;
        setConnectionStatus(normalized);
        if (normalized !== 'ready') {
          setCurrentCadence(null);
          setCurrentSteps(null);
          setCurrentSpeedMps(null);
          setCurrentDistanceMeters(null);
        }
      });

      const cadenceSub = HealthKitCadence.addCadenceListener((event) => {
        setCurrentCadence(event.cadence);
        setCadenceReadings((n) => n + 1);
        if (event.steps != null) setCurrentSteps(event.steps);
        // Speed is omitted from the payload when the Watch has none yet
        // (no GPS fix) — keep the last known value rather than flickering.
        if (event.speedMps != null) setCurrentSpeedMps(event.speedMps);
        if (event.distanceMeters != null) setCurrentDistanceMeters(event.distanceMeters);
      });

      return () => {
        statusSub.remove();
        cadenceSub.remove();
      };
    }

    if (cadenceSource === 'bleSensor') {
      // A Bluetooth footpod (running) or crank sensor (cycling), paired on
      // the Sensors screen. It reconnects by itself; "ready" = one is
      // connected and sending.
      const connected = new Map<string, string>();
      const refresh = () => {
        const name = [...connected.values()][0] ?? null;
        setDeviceName(name);
        setConnectionStatus(connected.size > 0 ? 'ready' : 'idle');
        if (connected.size === 0) {
          setCurrentCadence(null);
          setCurrentSpeedMps(null);
        }
      };
      BleSensors.getState()
        .then((state) => {
          state.sensors.filter((s) => s.state === 'connected').forEach((s) => connected.set(s.id, s.name));
          refresh();
        })
        .catch(() => {});
      const subs = [
        BleSensors.addConnectionStateListener((event) => {
          if (event.state === 'connected') {
            BleSensors.getState()
              .then((state) => {
                connected.set(event.id, state.sensors.find((s) => s.id === event.id)?.name ?? 'Sensor');
                refresh();
              })
              .catch(() => {});
          } else if (event.state !== 'connecting') {
            connected.delete(event.id);
            refresh();
          }
        }),
        BleSensors.addRunningCadenceListener((event) => {
          // Low numbers pass through (standing still is 0): the coach
          // ignores anything under a running cadence, and the screen must
          // not keep showing the last running number after a stop.
          setCurrentCadence(Math.round(event.spm));
          setCadenceReadings((n) => n + 1);
          if (event.speedMps != null) setCurrentSpeedMps(event.speedMps);
        }),
        BleSensors.addCyclingCadenceListener((event) => {
          setCurrentCadence(Math.round(event.rpm));
          setCadenceReadings((n) => n + 1);
        }),
      ];
      setCurrentSteps(null);
      setCurrentDistanceMeters(null);
      return () => subs.forEach((s) => s.remove());
    }

    setConnectionStatus('idle');
    setDeviceName(null);
    setCurrentCadence(null);
    setCurrentSteps(null);
    setCurrentSpeedMps(null);
    setCurrentDistanceMeters(null);
  }, [cadenceSource]);

  // Same idea for Garmin: is a watch remembered, and is Adagio on it?
  // Re-checked whenever the connection status changes, since getAppStatus
  // only works while the watch is actually connected.
  useEffect(() => {
    if (cadenceSource !== 'garmin') {
      setGarminStatus(null);
      return;
    }
    GarminCadence.getWatchAppStatus().then(setGarminStatus).catch(() => {});
  }, [cadenceSource, connectionStatus]);

  // Know up front whether there's a Watch with Adagio on it, so Settings
  // and the workout screen can say something more useful than "Not connected".
  useEffect(() => {
    if (cadenceSource !== 'appleWatch') {
      setWatchStatus(null);
      return;
    }
    HealthKitCadence.getWatchStatus().then(setWatchStatus).catch(() => {});
  }, [cadenceSource]);

  const findDevice = () => {
    if (cadenceSource === 'garmin') {
      GarminCadence.findDevice();
    }
  };

  const requestHealthAccess = async () => {
    // Both sources need this — the phone reads step statistics off a
    // mirrored (appleWatch) session too, same authorization as its own.
    if (cadenceSource === 'healthkit' || cadenceSource === 'appleWatch') {
      await HealthKitCadence.requestAuthorization();
    }
  };

  const startTracking = async () => {
    if (cadenceSource === 'healthkit') {
      await HealthKitCadence.start();
    }
  };

  const stopTracking = async () => {
    if (cadenceSource === 'healthkit') {
      await HealthKitCadence.stop();
    }
  };

  const setTargetCadence = async (target: number | null, tolerance: number, options?: TargetPaceOptions) => {
    if (cadenceSource === 'appleWatch') {
      await HealthKitCadence.setTargetCadence(target, tolerance, options);
    }
    if (cadenceSource === 'garmin') {
      await GarminCadence.setTargetCadence(
        target,
        tolerance,
        options?.paceUnit ?? null,
        options?.targetPaceSeconds ?? null,
      );
    }
  };

  // The Watch gets settings and beat in one message, so remember both.
  const pulseConfigRef = useRef<WatchPulseConfig | null>(null);
  const pulseBeatRef = useRef<WatchPulseBeat | null>(null);

  const setPulseConfig = async (config: WatchPulseConfig) => {
    pulseConfigRef.current = config;
    if (cadenceSource === 'appleWatch') {
      await HealthKitCadence.setPulseConfig({ ...config, beat: pulseBeatRef.current });
    }
    if (cadenceSource === 'garmin') await GarminCadence.setPulseConfig(config);
  };

  const setPulseBeat = async (beat: WatchPulseBeat | null) => {
    pulseBeatRef.current = beat;
    if (cadenceSource === 'appleWatch' && pulseConfigRef.current) {
      await HealthKitCadence.setPulseConfig({ ...pulseConfigRef.current, beat });
    }
  };

  const sendPulseCue = async (cue: string) => {
    if (cadenceSource === 'appleWatch') await HealthKitCadence.sendPulseCue(cue);
    if (cadenceSource === 'garmin') await GarminCadence.sendPulseCue(cue);
  };

  const openGarminApp = async (): Promise<{
    result: GarminCadence.OpenWatchAppResult | 'none';
    problem: string | null;
  }> => {
    if (cadenceSource !== 'garmin') return { result: 'none', problem: null };
    const result = await GarminCadence.openWatchApp();
    const problems: Partial<Record<GarminCadence.OpenWatchAppResult, string>> = {
      noDevice: 'No Garmin watch is set up yet. Go to Settings and tap Find Device.',
      notConnected:
        'Your Garmin watch isn’t connected. Make sure it’s nearby with Bluetooth on, or go to Settings and reconnect it.',
      notInstalled: 'The Adagio app isn’t installed on your Garmin watch.',
      promptNotShown: 'Your watch didn’t show the prompt. Open Adagio on the watch to start.',
      failed: 'Couldn’t reach your Garmin watch. Open Adagio on the watch, or go to Settings and reconnect it.',
    };
    return { result, problem: problems[result] ?? null };
  };

  const startWatchWorkout = async () => {
    if (cadenceSource === 'appleWatch') {
      await HealthKitCadence.startWatchWorkout();
    }
  };

  const reconnectWatch = async () => {
    if (cadenceSource === 'appleWatch') {
      setWatchStatus(await HealthKitCadence.reconnectWatch());
    }
  };

  const endWorkout = async () => {
    if (cadenceSource === 'healthkit') await HealthKitCadence.stop();
    if (cadenceSource === 'appleWatch') await HealthKitCadence.endWatchWorkout();
    if (cadenceSource === 'garmin') await GarminCadence.stopWatchWorkout();
  };

  return (
    <LiveCadenceContext.Provider
      value={{
        connectionStatus,
        deviceName,
        currentCadence,
        cadenceReadings,
        watchAppRunning:
          cadenceSource === 'garmin' ? garminAppRunning : cadenceSource === 'appleWatch' && connectionStatus === 'ready',
        currentSteps,
        currentSpeedMps,
        currentDistanceMeters,
        findDevice,
        requestHealthAccess,
        startTracking,
        stopTracking,
        setTargetCadence,
        garminStatus,
        openGarminApp,
        watchStatus,
        startWatchWorkout,
        reconnectWatch,
        currentHeartRate,
        heartRateReadings,
        setPulseConfig,
        setPulseBeat,
        sendPulseCue,
        endWorkout,
      }}
    >
      {children}
    </LiveCadenceContext.Provider>
  );
}

export function useLiveCadence() {
  const ctx = useContext(LiveCadenceContext);
  if (!ctx) throw new Error('useLiveCadence must be used within LiveCadenceProvider');
  return ctx;
}
