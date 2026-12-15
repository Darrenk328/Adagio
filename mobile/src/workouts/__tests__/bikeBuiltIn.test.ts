import { buildSampleRides, DEFAULT_BASE_RPM } from '../bikeBuiltIn';
import { estimateTotalSeconds, expandSteps, toSegments, validateWorkout } from '../model';

describe('sample rides', () => {
  const rides = buildSampleRides(85);

  it('builds five rides with stable ids', () => {
    expect(rides.map((r) => r.id)).toEqual([
      'builtin-ride-spin-ups',
      'builtin-ride-steady-spin',
      'builtin-ride-cadence-ladder',
      'builtin-ride-low-and-high',
      'builtin-ride-long-easy',
    ]);
    expect(rides.every((r) => r.sport === 'bike' && r.builtIn)).toBe(true);
  });

  it('every ride is valid and can run on the engine', () => {
    for (const ride of rides) {
      expect(validateWorkout(ride).ok).toBe(true);
      const result = toSegments(ride, { easyCadence: 85 });
      expect(result.ok).toBe(true);
    }
  });

  it('keeps every target in a sensible pedalling range', () => {
    for (const base of [40, 60, 85, 100, 110, 200, Number.NaN]) {
      for (const ride of buildSampleRides(base)) {
        for (const step of expandSteps(ride)) {
          if (step.cadenceTarget != null) {
            expect(step.cadenceTarget).toBeGreaterThanOrEqual(50);
            expect(step.cadenceTarget).toBeLessThanOrEqual(120);
          }
        }
      }
    }
  });

  it('uses the default cadence for nonsense input, and is the same every time', () => {
    expect(buildSampleRides(Number.NaN)).toEqual(buildSampleRides(DEFAULT_BASE_RPM));
    expect(buildSampleRides(85)).toEqual(buildSampleRides(85));
  });

  it('has the durations it says', () => {
    expect(estimateTotalSeconds(rides[1])).toBe(30 * 60);
    expect(estimateTotalSeconds(rides[4])).toBe(60 * 60);
    expect(estimateTotalSeconds(rides[0])).toBe((8 + 6 * 3 + 5) * 60);
  });
});
