import { useCallback, useEffect, useRef, useState } from 'react';
import * as LocationTracking from '../../modules/location-tracking';
import type { LocationPermission } from '../../modules/location-tracking';

/**
 * [latitude, longitude, timeMs, altitudeM]: position rounded to ~1 m, the
 * fix's Unix time in ms, altitude to 0.1 m (null when unknown). The time is
 * what a Strava upload needs; workouts saved before 2026-10-04 have only
 * [lat, lon] and can be mapped but not uploaded.
 */
export type RoutePoint = [number, number] | [number, number, number, number | null];

// A long run at a 5 m distance filter is thousands of points. 2000 keeps
// a ~10 km run at full detail for the Strava upload while bounding the
// history file (~90 KB per workout).
const MAX_SAVED_POINTS = 2000;
const SPEED_SMOOTHING = 0.3;
// Below this GPS speed the runner is effectively stopped: show no pace.
const MIN_MOVING_SPEED_MPS = 0.5;

function round5(n: number): number {
  return Math.round(n * 1e5) / 1e5;
}

/** Evenly thin a route to at most `max` points, always keeping both ends. */
function decimate(points: RoutePoint[], max: number): RoutePoint[] {
  if (points.length <= max) return points.slice();
  const step = (points.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => points[Math.round(i * step)]);
}

/**
 * Phone GPS for the duration of a workout: live distance and pace, plus the
 * route for the summary map. Runs whenever `enabled` is true (Now Playing
 * passes "not a Garmin workout": the Garmin records its own GPS) and stops
 * when disabled or unmounted. Keeps running with the phone locked (the
 * `location` background mode), which also keeps Adagio itself running so
 * nudges and interval segment changes continue.
 */
export function useRunTracking(enabled: boolean) {
  const [permission, setPermission] = useState<LocationPermission | null>(null);
  const [distanceMeters, setDistanceMeters] = useState(0);
  const [speedMps, setSpeedMps] = useState<number | null>(null);
  // Counts GPS fixes, so pace coaching sees every reading (even when the
  // smoothed speed comes out unchanged).
  const [fixes, setFixes] = useState(0);
  const routeRef = useRef<RoutePoint[]>([]);
  const smoothedSpeedRef = useRef<number | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let subscription: { remove: () => void } | undefined;

    (async () => {
      const status = await LocationTracking.requestPermission().catch(() => 'denied' as const);
      if (cancelled) return;
      setPermission(status);
      if (status !== 'granted') return;

      routeRef.current = [];
      smoothedSpeedRef.current = null;
      setDistanceMeters(0);
      subscription = LocationTracking.addLocationListener((event) => {
        routeRef.current.push([
          round5(event.latitude),
          round5(event.longitude),
          Math.round(event.timestamp),
          event.altitude != null ? Math.round(event.altitude * 10) / 10 : null,
        ]);
        setDistanceMeters(event.distanceMeters);
        setFixes((n) => n + 1);
        if (event.speedMps != null) {
          const prev = smoothedSpeedRef.current;
          const next = prev == null ? event.speedMps : prev + SPEED_SMOOTHING * (event.speedMps - prev);
          smoothedSpeedRef.current = next;
          setSpeedMps(next >= MIN_MOVING_SPEED_MPS ? next : null);
        }
      });
      await LocationTracking.start().catch((err) => console.warn('[useRunTracking] start failed:', err));
    })();

    return () => {
      cancelled = true;
      subscription?.remove();
      void LocationTracking.stop().catch(() => {});
    };
  }, [enabled]);

  const getRoute = useCallback(() => decimate(routeRef.current, MAX_SAVED_POINTS), []);

  return {
    /** GPS is running for this workout. */
    active: enabled && permission === 'granted',
    /** null until asked; 'denied' means the runner turned location off. */
    permission: enabled ? permission : null,
    distanceMeters,
    /** Smoothed GPS speed; null when stopped or unknown. */
    speedMps,
    /** Number of GPS fixes so far. */
    fixes,
    /** The route so far, thinned for saving. */
    getRoute,
  };
}
