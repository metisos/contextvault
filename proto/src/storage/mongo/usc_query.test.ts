import { test } from "node:test";
import assert from "node:assert/strict";
import { spatialDistanceMeters, haversineMeters, isGeographicFrame } from "./usc_query.js";

test("haversineMeters: 0.01 deg of latitude is ~1113 m", () => {
  const d = haversineMeters(38.62, -90.2, 38.63, -90.2);
  assert.ok(Math.abs(d - 1113) < 10, `expected ~1113 m, got ${d}`);
});

test("isGeographicFrame: recognizes wgs84 / epsg:4326, rejects campus", () => {
  assert.equal(isGeographicFrame("wgs84"), true);
  assert.equal(isGeographicFrame("EPSG:4326"), true);
  assert.equal(isGeographicFrame("campus"), false);
});

test("spatialDistanceMeters(wgs84): returns METERS, not degrees", () => {
  // The bug: a 0.01-degree gap was returned as 0.01 (treated as meters),
  // collapsing every spatial factor toward 1.0. It must be ~1113 m.
  const d = spatialDistanceMeters([38.62, -90.2, 0], [38.63, -90.2, 0], "wgs84");
  assert.ok(d > 1000, `expected metric distance > 1000 m, got ${d}`);
});

test("spatialDistanceMeters(wgs84): identical points = 0", () => {
  assert.equal(spatialDistanceMeters([38.62, -90.2, 0], [38.62, -90.2, 0], "wgs84"), 0);
});

test("spatialDistanceMeters(wgs84): includes altitude delta (meters)", () => {
  const d = spatialDistanceMeters([38.62, -90.2, 0], [38.62, -90.2, 30], "wgs84");
  assert.ok(Math.abs(d - 30) < 1e-6, `expected 30 m vertical, got ${d}`);
});

test("spatialDistanceMeters(campus): non-geographic frame stays Euclidean meters", () => {
  // 3-4-5 triangle in metric campus coordinates.
  const d = spatialDistanceMeters([0, 0, 0], [3, 4, 0], "campus");
  assert.equal(d, 5);
});

test("spatial factor now discriminates near vs far (regression)", () => {
  const sigma2 = 25 * 25 + 1000 * 1000; // σs=25m, query radius r_s=1km
  const near = spatialDistanceMeters([38.62, -90.2, 0], [38.625, -90.2, 0], "wgs84"); // ~556 m
  const far = spatialDistanceMeters([38.62, -90.2, 0], [38.67, -90.2, 0], "wgs84"); // ~5.6 km
  const fNear = Math.exp(-(near * near) / (2 * sigma2));
  const fFar = Math.exp(-(far * far) / (2 * sigma2));
  assert.ok(fNear > 0.5, `near point should score high, got ${fNear}`);
  assert.ok(fFar < 0.05, `far point should fall below threshold, got ${fFar}`);
});
