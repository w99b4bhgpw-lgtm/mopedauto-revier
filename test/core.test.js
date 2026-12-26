import test from 'node:test'; import assert from 'node:assert/strict'; import { createRequire } from 'node:module'; import { readFileSync } from 'node:fs';
import * as C from '../core.js';
const m = { exports: {} }; new Function('module', 'exports', 'require', readFileSync(new URL('../lib/h3-js.umd.js', import.meta.url), 'utf8'))(m, m.exports, createRequire(import.meta.url));
const h3 = m.exports;
test('Polyline wird richtig gelesen', () => assert.deepEqual(C.decodePolyline6('_izlhA~rlgdF_{geC~ywl@_kwzCn`{nI'), [[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]]));
test('Abstand und Richtung', () => { assert.ok(Math.abs(C.dist([10, 48], [10, 49]) - 111195) < 50); assert.ok(Math.abs(C.bearing([10, 48], [11, 48]) - 90) < 1); });
test('Lücken zwischen GPS-Punkten: zusammenhängende Felder', () => {
  const cs = [...C.cellsBetween(h3, [9.99, 48.4], [9.995, 48.401])]; assert.ok(cs.length > 2);
  for (let i = 1; i < cs.length; i++) assert.ok(h3.gridDistance(cs[i - 1], cs[i]) <= 1);
});
test('Nur Mopedauto-Tempo mit gutem GPS zählt', () => { assert.ok(C.counts(10, 45)); assert.ok(!C.counts(10, 4)); assert.ok(!C.counts(10, 120)); assert.ok(!C.counts(90, 45)); });
test('Sprünge werden nicht aufgefüllt', () => { assert.ok(C.bridgeable({ p: [10, 48], t: 0 }, { p: [10, 48.0002], t: 2000 })); assert.ok(!C.bridgeable({ p: [10, 48], t: 0 }, { p: [10, 48.1], t: 2000 })); });
test('Hin und zurück auf derselben Straße springt nicht', () => {
  const line = [[10, 48], [10, 48.02], [10, 48]], cum = C.cumulative(line);
  assert.ok(C.locate(line, cum, [10, 48.01], 1).along > cum[1] || C.locate(line, cum, [10, 48.01], 0).along < cum[1]);
  assert.ok(C.locate(line, cum, [10.01, 48.01], 0).off > 700);
});
test('Kontrolle erkennt Radweg und Autobahn', () => assert.deepEqual(C.auditEdges([{ use: 'cycleway', road_class: 'service_other', length: .2 }, { use: 'road', road_class: 'motorway', length: 1 }, { use: 'road', road_class: 'primary', length: 5 }]), { motorway: 1, narrow: .2, track: 0 }));
test('Ziele und Formate', () => { assert.equal(C.milestone(1).next[0], 'Monaco'); assert.equal(C.milestone(1e6).next, null); assert.equal(C.fmtDur(3900), '1 h 05'); assert.equal(C.fmtDist(240), '250 m'); });
