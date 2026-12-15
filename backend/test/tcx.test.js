import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTcx } from '../src/services/tcx.js';

const start = Date.UTC(2026, 10, 17, 8, 0, 0);
const points = [
  [51.5, -0.12, start, 20],
  [51.5005, -0.12, start + 10_000, 21],
  [51.501, -0.12, start + 20_000, 22],
];

test('a run is written as Running with one-foot RunCadence', () => {
  const tcx = buildTcx({ startedAtMs: start, durationSec: 20, points, samples: [{ t: 0, cadence: 170 }, { t: 15, cadence: 172 }] });
  assert.match(tcx, /<Activity Sport="Running">/);
  assert.match(tcx, /<ns3:RunCadence>85<\/ns3:RunCadence>/);
  assert.doesNotMatch(tcx, /<Cadence>/);
});

test('a ride is written as Biking with crank RPM in <Cadence>, not halved', () => {
  const tcx = buildTcx({ startedAtMs: start, durationSec: 20, points, samples: [{ t: 0, cadence: 88 }], sport: 'bike' });
  assert.match(tcx, /<Activity Sport="Biking">/);
  assert.match(tcx, /<Cadence>88<\/Cadence>/);
  assert.doesNotMatch(tcx, /RunCadence/);
});

test('ride cadence sits before Extensions-free trackpoint end and after distance (TCX element order)', () => {
  const tcx = buildTcx({ startedAtMs: start, durationSec: 20, points, samples: [{ t: 0, cadence: 90 }], sport: 'bike' });
  const point = tcx.slice(tcx.indexOf('<Trackpoint>'), tcx.indexOf('</Trackpoint>'));
  assert.ok(point.indexOf('<DistanceMeters>') < point.indexOf('<Cadence>'));
});

test('ride cadence is capped at the format limit and missing samples write no cadence', () => {
  const high = buildTcx({ startedAtMs: start, durationSec: 20, points, samples: [{ t: 0, cadence: 400 }], sport: 'bike' });
  assert.match(high, /<Cadence>254<\/Cadence>/);
  const none = buildTcx({ startedAtMs: start, durationSec: 20, points, samples: [], sport: 'bike' });
  assert.doesNotMatch(none, /<Cadence>/);
});

test('an unknown sport is treated as a run', () => {
  const tcx = buildTcx({ startedAtMs: start, durationSec: 20, points, samples: [], sport: 'swim' });
  assert.match(tcx, /<Activity Sport="Running">/);
});
