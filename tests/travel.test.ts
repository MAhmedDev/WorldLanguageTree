import { describe, expect, it } from "vitest";
import { frameBounds, frameCamera, outlineRadius, pointAlong, travelPath, type LngLat } from "../src/map/travel.ts";
import { distanceKm, greatCircle } from "../src/data/model.ts";

describe("framing points", () => {
  it("frames Aotearoa and Hawaiʻi across the Pacific, not across Africa", () => {
    const [[w], [e]] = frameBounds([{ lat: -38, lng: 176.5 }, { lat: 20, lng: -155.4 }]);
    expect(e - w).toBeCloseTo(28.1);
    expect((w + e) / 2).toBeCloseTo(190.55);
  });
  it("leaves ordinary groups alone", () => {
    expect(frameBounds([{ lat: 52, lng: -1 }, { lat: 60, lng: 10 }])).toEqual([[-1, 52], [10, 60]]);
  });
  it("centres the camera between the points and zooms in on closer groups", () => {
    const pacific = frameCamera([{ lat: -38, lng: 176.5 }, { lat: 20, lng: -155.4 }], 400, 120, 3.6);
    expect(pacific.center[1]).toBeCloseTo(-9);
    expect(pacific.center[0]).toBeCloseTo(-169.45);
    const northSea = frameCamera([{ lat: 52, lng: -1 }, { lat: 60, lng: 10 }], 400, 120, 3.6);
    expect(northSea.zoom).toBeGreaterThan(pacific.zoom);
    expect(frameCamera([{ lat: 5, lng: 7 }], 400, 120, 3.3)).toEqual({ center: [7, 5], zoom: 3.3 });
  });
  it("frames a single point", () => {
    expect(frameBounds([{ lat: 5, lng: 7 }])).toEqual([[7, 5], [7, 5]]);
  });
});

describe("travelling", () => {
  const close = (a: LngLat, b: LngLat) => {
    expect(a[1]).toBeCloseTo(b[1], 4);
    expect((((a[0] - b[0]) % 360) + 360) % 360).toBeCloseTo(0, 4);
  };
  const thread = greatCircle({ lat: 10, lng: 120 }, { lat: 20, lng: -155 });

  it("starts at the camera and ends on the language", () => {
    const path = travelPath([30, 40], [-155, 20], thread);
    close(path(0), [30, 40]);
    close(path(1), [-155, 20]);
  });
  it("is one unbroken move, even over the antimeridian", () => {
    const path = travelPath([30, 40], [-155, 20], thread);
    let prev = path(0);
    for (let t = 0.01; t <= 1; t += 0.01) {
      const p = path(t);
      const dLng = Math.abs(((p[0] - prev[0] + 540) % 360) - 180);
      expect(dLng).toBeLessThan(8);
      expect(Math.abs(p[1] - prev[1])).toBeLessThan(8);
      prev = p;
    }
  });
  it("runs light from one end of a thread to the other", () => {
    close(pointAlong(thread, 0), thread[0]);
    close(pointAlong(thread, 1), thread[thread.length - 1]);
  });
});

describe("arched threads", () => {
  const rome = { lat: 41.9, lng: 12.5 };
  const delhi = { lat: 28.6, lng: 77.2 };
  it("keep their ends exactly and bow north by the share asked for", () => {
    const straight = greatCircle(rome, delhi);
    const arched = greatCircle(rome, delhi, 48, 0.2);
    for (const i of [0, 48]) {
      expect(arched[i][0]).toBeCloseTo(straight[i][0], 6);
      expect(arched[i][1]).toBeCloseTo(straight[i][1], 6);
    }
    const mid = (p: [number, number]) => ({ lng: p[0], lat: p[1] });
    expect(arched[24][1]).toBeGreaterThan(straight[24][1]);
    expect(distanceKm(mid(arched[24]), mid(straight[24])) / distanceKm(rome, delhi)).toBeCloseTo(0.2, 2);
  });
  it("stay continuous across the antimeridian", () => {
    const line = greatCircle({ lat: -41, lng: 174 }, { lat: 20, lng: -156 }, 48, 0.2);
    for (let i = 1; i < line.length; i++) expect(Math.abs(line[i][0] - line[i - 1][0])).toBeLessThan(10);
  });
});

describe("the globe's outline", () => {
  it("nears its true radius from far away and matches the drawn globe up close", () => {
    const r = 512 / (2 * Math.PI);
    expect(outlineRadius(0, 0, 1e6)).toBeCloseTo(r, 1);
    // measured on screen: zoom 1.9 at 28°N in a 900px tall window draws a globe 281px in radius
    expect(outlineRadius(1.9, 28, 1350)).toBeGreaterThan(276);
    expect(outlineRadius(1.9, 28, 1350)).toBeLessThan(286);
  });
});
