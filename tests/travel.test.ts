import { describe, expect, it } from "vitest";
import { frameBounds, frameCamera, pointAlong, travelPath, type LngLat } from "../src/map/travel.ts";
import { greatCircle } from "../src/data/model.ts";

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
