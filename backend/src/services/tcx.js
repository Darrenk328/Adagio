/**
 * Builds a Garmin Training Center (TCX v2) file for a Strava upload.
 *
 * Strava reads from each Trackpoint: time, position, altitude, distance,
 * heart rate, and running cadence from the ActivityExtension v2 RunCadence
 * element. From the Lap it uses only TotalTimeSeconds, DistanceMeters and
 * Calories. The device name comes from <Creator><Name>.
 * (https://developers.strava.com/docs/uploads/)
 *
 * Cadence: TCX/FIT store running cadence per leg (strides/min), i.e. half
 * of Adagio's steps/min. Strava displays it doubled again as steps/min.
 */

const EARTH_RADIUS_M = 6371008.8;

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

/** Great-circle distance between two [lat, lon] points, metres. */
export function haversineMeters(a, b) {
  const dLat = toRad(b[0] - a[0]);
  const dLon = toRad(b[1] - a[1]);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

function iso(ms) {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function num(n, digits) {
  return Number(n.toFixed(digits)).toString();
}

/**
 * Nearest cadence sample (steps/min) to a time offset, if one is within
 * 10 s. samples: [{ t: secondsSinceStart, cadence }], sorted by t.
 */
function cadenceAt(samples, offsetSec) {
  if (!samples.length) return null;
  let lo = 0;
  let hi = samples.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].t < offsetSec) lo = mid + 1;
    else hi = mid;
  }
  const candidates = [samples[lo], samples[lo - 1]].filter(Boolean);
  const best = candidates.reduce((a, b) => (Math.abs(a.t - offsetSec) <= Math.abs(b.t - offsetSec) ? a : b));
  return Math.abs(best.t - offsetSec) <= 10 ? best.cadence : null;
}

/**
 * @param {object} run
 * @param {number} run.startedAtMs   Unix ms the workout started
 * @param {number} run.durationSec   Workout duration
 * @param {Array<[number, number, number, number|null]>} run.points
 *        [lat, lon, timeMs, altitudeM] in time order
 * @param {Array<{t:number, cadence:number}>} [run.samples]  steps/min over time
 * @returns {string} TCX XML
 */
export function buildTcx({ startedAtMs, durationSec, points, samples = [], sport = 'run' }) {
  // A ride: Sport="Biking", and cadence is crank turns per minute in the
  // plain <Cadence> element. A run: steps per minute, written the TCX way
  // as <RunCadence> for one foot (half).
  const ride = sport === 'bike';
  const sortedSamples = samples
    .filter((s) => Number.isFinite(s.t) && Number.isFinite(s.cadence) && s.cadence > 0)
    .sort((a, b) => a.t - b.t);

  let cumulative = 0;
  const trackpoints = points.map((p, i) => {
    if (i > 0) cumulative += haversineMeters(points[i - 1], p);
    const [lat, lon, timeMs, alt] = p;
    const spm = cadenceAt(sortedSamples, (timeMs - startedAtMs) / 1000);
    return [
      '          <Trackpoint>',
      `            <Time>${iso(timeMs)}</Time>`,
      `            <Position><LatitudeDegrees>${num(lat, 6)}</LatitudeDegrees><LongitudeDegrees>${num(lon, 6)}</LongitudeDegrees></Position>`,
      alt != null ? `            <AltitudeMeters>${num(alt, 1)}</AltitudeMeters>` : null,
      `            <DistanceMeters>${num(cumulative, 1)}</DistanceMeters>`,
      spm != null && ride ? `            <Cadence>${Math.min(254, Math.round(spm))}</Cadence>` : null,
      spm != null && !ride
        ? `            <Extensions><ns3:TPX><ns3:RunCadence>${Math.round(spm / 2)}</ns3:RunCadence></ns3:TPX></Extensions>`
        : null,
      '          </Trackpoint>',
    ]
      .filter(Boolean)
      .join('\n');
  });

  const start = iso(startedAtMs);
  return `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"
  xmlns:ns3="http://www.garmin.com/xmlschemas/ActivityExtension/v2"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <Activities>
    <Activity Sport="${ride ? 'Biking' : 'Running'}">
      <Id>${start}</Id>
      <Lap StartTime="${start}">
        <TotalTimeSeconds>${Math.round(durationSec)}</TotalTimeSeconds>
        <DistanceMeters>${num(cumulative, 1)}</DistanceMeters>
        <Calories>0</Calories>
        <Intensity>Active</Intensity>
        <TriggerMethod>Manual</TriggerMethod>
        <Track>
${trackpoints.join('\n')}
        </Track>
      </Lap>
      <Creator xsi:type="Device_t">
        <Name>Adagio</Name>
        <UnitId>0</UnitId>
        <ProductID>0</ProductID>
        <Version><VersionMajor>1</VersionMajor><VersionMinor>0</VersionMinor></Version>
      </Creator>
    </Activity>
  </Activities>
</TrainingCenterDatabase>
`;
}
