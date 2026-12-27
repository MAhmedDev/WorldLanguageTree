import { createEffect, createMemo, createSignal, onSettled } from "solid-js";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { useAtlas } from "../state/atlas.tsx";
import { aliveAt, ancestors } from "../data/model.ts";
import { CONTACT_GOLD, buildStyle } from "./style.ts";
import { fontFor } from "../lib/scripts.ts";
import { COLUMNS_MIN, RIDE_MS, ageLight, cardColumn, quoteColumn } from "../story/cinematic.ts";
import { isFinale } from "../story/finale.ts";
import { pickSpecimen } from "../story/Specimen.tsx";
import { speechProgress } from "../lib/narrator.ts";
import { frameCamera, outlineRadius, pointAlong, travelPath, type LngLat } from "./travel.ts";
import { isLoading, reveal } from "../lib/loader.ts";
import { IconButton } from "../ui/Icon.tsx";

const INTERACTIVE = ["presence-core", "presence-glow"];
/** a phone in portrait: the globe fills the width and pages become bottom sheets */
const narrow = () => window.innerWidth <= 860;
const homeZoom = () => (window.innerWidth < 500 ? 1.25 : window.innerWidth < 700 ? 1.1 : 1.9);
maplibregl.setWorkerUrl(workerUrl);

type Padding = { left: number; right: number; top: number; bottom: number };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

export function GlobeMap() {
  const { atlas, state, actions, reducedMotion, epoch } = useAtlas();
  const [map, setMap] = createSignal<maplibregl.Map | null>(null, { ownedWrite: true });
  const [zoom, setZoom] = createSignal(1.6);
  let container: HTMLDivElement | undefined;
  let stars: HTMLDivElement | undefined;
  let stopIdle = () => {};
  let controls = { zoomIn: () => {}, zoomOut: () => {}, home: () => {} };
  /** the next camera flight also levels the globe (Recentre) */
  let levelNext = false;
  /** plain mirror: a guided mode (story or journey) owns the camera */
  let guided = false;
  /** plain mirror: the story is open, told as one continuous shot (see story/cinematic.ts) */
  let cinematic = false;
  /** plain mirror: the closing view, every language and every thread at once */
  let finale = false;
  /** the reader has taken the camera: no drifting until the story next moves it */
  let yielded = false;
  /** arcs (indices) whose light is running */
  let lit: number[] = [];
  /** a camera ride along a thread, in progress */
  let ride: { path: (t: number) => LngLat; start: number; ms: number; z0: number; z1: number; dip: number; pitch: number; bearing: number; pad0: Padding; pad1: Padding } | null = null;

  onSettled(() => {
    if (!container) return;
    const m = new maplibregl.Map({
      container,
      style: buildStyle(atlas),
      center: [35, 28],
      zoom: homeZoom(),
      minZoom: 0.6,
      maxZoom: 8,
      maxPitch: 60,
      attributionControl: { compact: true, customAttribution: "Natural Earth · Glottolog (CC-BY 4.0)" },
      renderWorldCopies: false,
      fadeDuration: 0
    });
    // the globe is the reader's: drag to spin, pinch or scroll to zoom, two fingers to tilt and turn
    m.touchZoomRotate.enable();
    m.touchPitch.enable();

    let idleSince = performance.now();
    let userActive = false;
    const touched = () => {
      userActive = true;
      idleSince = performance.now();
    };
    m.on("mousedown", touched);
    m.on("touchstart", touched);
    m.on("wheel", touched);
    const released = () => {
      userActive = false;
      idleSince = performance.now();
    };
    m.on("dragend", released);
    m.on("mouseup", released); // a click without a drag ends here
    m.on("touchend", released);
    m.on("moveend", (e: { originalEvent?: Event }) => {
      if (e.originalEvent) released();
    });
    m.on("zoom", () => setZoom(m.getZoom()));
    // sunlight and shadow, fixed in space: the world turns through them. Under the labels, over the map.
    const shade = document.createElement("div");
    shade.className = "globe-shade";
    m.getCanvas().after(shade);
    const light = () => {
      const c = m.getCenter();
      const p = m.project(c);
      const fov = (m.getVerticalFieldOfView() * Math.PI) / 180;
      const r = outlineRadius(m.getZoom(), c.lat, m.getContainer().clientHeight / 2 / Math.tan(fov / 2));
      shade.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) scale(${(r / 500).toFixed(4)})`;
      // a tilted globe has another outline, and close up there is no edge left to shade
      shade.style.opacity = String(Math.max(0, 1 - m.getPitch() / 25) * Math.max(0, Math.min(1, 5 - m.getZoom())));
    };
    light();
    m.on("resize", light);
    m.on("move", () => {
      light();
      declutter();
      // the stars lie far behind the globe: they shift a little as it turns (sine, so no seam at 180°)
      if (stars && !reducedMotion) {
        const c = m.getCenter();
        stars.style.transform = `translate3d(${(-Math.sin((c.lng * Math.PI) / 180) * 46).toFixed(1)}px, ${(c.lat * 0.5).toFixed(1)}px, 0) scale(${(1 + m.getZoom() * 0.012).toFixed(3)})`;
      }
    });
    m.on("moveend", () => declutter(true));

    m.on("load", () => setMap(m));
    // idle = every coastline and light is drawn: only now is the globe worth showing
    m.once("idle", () => void reveal().then(() => (idleSince = performance.now())));

    // fingers are broad: a tap picks the nearest point within reach that exists at this moment
    const coarse = matchMedia("(pointer: coarse)").matches;
    const pick = (pt: maplibregl.Point, r: number) => {
      const { x, y } = pt;
      const hits = m.queryRenderedFeatures(
        [
          [x - r, y - r],
          [x + r, y + r]
        ],
        { layers: INTERACTIVE }
      );
      let best: (typeof hits)[number] | undefined;
      let bestD = Infinity;
      for (const f of hits) {
        if (f.geometry.type !== "Point" || pState[Number(f.id)]?.b !== 1) continue;
        const p = m.project(f.geometry.coordinates as [number, number]);
        const d = (p.x - x) ** 2 + (p.y - y) ** 2;
        if (d < bestD) {
          bestD = d;
          best = f;
        }
      }
      return best ? String(best.properties.languoid) : null;
    };
    m.on("click", (e: maplibregl.MapMouseEvent) => {
      const id = pick(e.point, coarse ? 16 : 5);
      if (!id) return;
      navigator.vibrate?.(8);
      window.dispatchEvent(new CustomEvent("globe-interact", { detail: { tap: true } }));
      actions.visit(id);
    });
    m.on("mousemove", (e: maplibregl.MapMouseEvent) => {
      const id = pick(e.point, 5);
      m.getCanvas().style.cursor = id ? "pointer" : "";
      actions.hover(id);
    });

    // slow ambient rotation while idle
    let raf = 0;
    let last = performance.now();
    const spin = (t: number) => {
      const dt = t - last;
      last = t;
      if (!reducedMotion && !isLoading() && (finale ? !yielded && !m.isMoving() : !guided && !userActive && !m.isMoving() && t - idleSince > 4000 && m.getZoom() < 3)) {
        const c = m.getCenter();
        m.jumpTo({ center: [c.lng + dt * (finale ? 0.006 : 0.0016), c.lat] });
      }
      if (ride) step(m, t);
      else if (cinematic) drift(m);
      if (!reducedMotion) runLight(m, t);
      raf = requestAnimationFrame(spin);
    };
    // the ride: one unbroken move, pulling back in proportion to the distance
    const step = (m: maplibregl.Map, now: number) => {
      const r = ride!;
      const t = Math.min(1, Math.max(0, (now - r.start) / r.ms));
      const e = t * t * (3 - 2 * t);
      const pad = (k: keyof Padding) => mix(r.pad0[k], r.pad1[k], e);
      m.jumpTo({
        center: r.path(t),
        zoom: mix(r.z0, r.z1, e) - r.dip * Math.sin(Math.PI * t) ** 2,
        pitch: r.pitch * (1 - e),
        bearing: r.bearing * (1 - e),
        padding: { left: pad("left"), right: pad("right"), top: pad("top"), bottom: pad("bottom") }
      });
      if (t >= 1) ride = null;
    };
    // the drift: a slow push-in paced by the narrator's voice, so a pause freezes the shot too
    let said = 0;
    const drift = (m: maplibregl.Map) => {
      const p = speechProgress();
      const d = p - said;
      said = p;
      if (d <= 0 || d > 0.2 || reducedMotion || yielded || userActive || m.isMoving()) return;
      const c = m.getCenter();
      m.jumpTo({ center: [c.lng + d * 5, c.lat], zoom: m.getZoom() + d * 0.25 });
    };
    // light along the threads of the languages being told, from origin to destination
    let litAt = 0;
    let dark = true;
    const runLight = (m: maplibregl.Map, t: number) => {
      const on = cinematic ? lit.filter(i => aState[i].b === 1) : [];
      if ((!on.length && dark) || t - litAt < 33) return;
      const source = m.getSource<maplibregl.GeoJSONSource>("pulses");
      if (!source) return;
      litAt = t;
      dark = !on.length;
      const TAIL = finale ? 10 : 24;
      const features = on.flatMap((i, n) => {
        const head = ((t / 3600 + n * 0.37) % 1) * 1.25; // the overshoot lets the tail arrive
        const color = A[i].kind === "contact" ? CONTACT_GOLD : (atlas.colors.get(A[i].rootId) ?? "#e8c170");
        // a molten-gold head, cooling into the family's own colour
        return Array.from({ length: TAIL }, (_, k) => ({ at: head - k * 0.012, a: (1 - k / TAIL) ** 1.5, hot: k < 5 }))
          .filter(p => p.at >= 0 && p.at <= 1)
          .map(p => ({ type: "Feature" as const, properties: { color: p.hot ? "#ffe9b0" : color, a: p.a }, geometry: { type: "Point" as const, coordinates: pointAlong(A[i].coords, p.at) } }));
      });
      source.setData(on.length ? { type: "FeatureCollection", features } : EMPTY);
    };
    raf = requestAnimationFrame(spin);
    stopIdle = () => (idleSince = performance.now() + 60000);
    // the reader moved the globe themselves: the story steps aside until play is pressed again
    m.on("movestart", (e: { originalEvent?: Event }) => {
      if (!e.originalEvent) return;
      touched();
      ride = null;
      yielded = true;
      actions.setAutoplay(false);
      window.dispatchEvent(new Event("globe-interact"));
    });
    controls = {
      zoomIn: () => m.zoomIn({ duration: 400 }),
      zoomOut: () => m.zoomOut({ duration: 400 }),
      home: () => {
        idleSince = performance.now();
        if (state.story || state.journey || state.selected) {
          levelNext = true;
          actions.refocus();
        }
        else m.easeTo({ zoom: homeZoom(), pitch: 0, bearing: 0, duration: reducedMotion ? 0 : 1200 });
      }
    };

    return () => {
      cancelAnimationFrame(raf);
      markers.clear();
      m.remove();
    };
  });

  // ---- feature-state sync: only features whose state changed are touched -------------
  const P = atlas.presence;
  const A = atlas.arcs;
  type Flags = { b: number; al: number; age: number; sel: number; hov: number; foc: number; rec: number };
  const fresh = (): Flags => ({ b: -1, al: -1, age: -1, sel: 0, hov: 0, foc: 0, rec: 0 });
  const pState = P.map(fresh);
  const aState = A.map(fresh);
  /** age stepped finely while a language "ignites", coarsely afterwards: identical look, far fewer updates */
  const stepAge = (a: number) => (a < 200 ? Math.floor(a / 10) * 10 : a < 2000 ? 200 + Math.floor((a - 200) / 300) * 300 : 2000);
  const put = (m: maplibregl.Map, source: string, id: number, cur: Flags, next: Partial<Flags>) => {
    let diff: Partial<Flags> | null = null;
    for (const k in next) {
      const key = k as keyof Flags;
      if (cur[key] !== next[key]) {
        (diff ??= {})[key] = next[key];
        cur[key] = next[key]!;
      }
    }
    if (diff) m.setFeatureState({ source, id }, diff);
  };
  const syncYear = (m: maplibregl.Map, y: number) => {
    for (let i = 0; i < P.length; i++) {
      const p = P[i];
      const b = y >= p.from ? 1 : 0;
      put(m, "presence", i, pState[i], { b, al: y <= p.to ? 1 : 0, age: b ? stepAge(y - p.from) : 0 });
    }
    for (let i = 0; i < A.length; i++) {
      const b = y >= A[i].from ? 1 : 0;
      put(m, "arcs", i, aState[i], { b, age: b ? stepAge(y - A[i].from) : 0 });
    }
  };
  const syncFlags = (m: maplibregl.Map, sel: string, hov: string, spot: Set<string>) => {
    const on = spot.size > 0;
    // a thread of contact belongs to both its ends
    const flags = (languoid: string, giver?: string) => {
      const lit = spot.has(languoid) || (!!giver && spot.has(giver));
      return {
        sel: languoid === sel || giver === sel ? 1 : 0,
        hov: languoid === hov || giver === hov ? 1 : 0,
        foc: on && lit ? 1 : 0,
        rec: on && !lit ? 1 : 0
      };
    };
    for (let i = 0; i < P.length; i++) put(m, "presence", i, pState[i], flags(P[i].languoid));
    for (let i = 0; i < A.length; i++) put(m, "arcs", i, aState[i], flags(A[i].languoid, A[i].giver));
  };

  // year → map, coalesced to one sync per animation frame
  let pendingYear: number | null = null;
  createEffect(
    () => ({ m: map(), year: state.year }),
    ({ m, year }) => {
      if (!m) return;
      if (pendingYear === null)
        requestAnimationFrame(() => {
          if (pendingYear !== null) syncYear(m, pendingYear);
          pendingYear = null;
        });
      pendingYear = year;
    }
  );

  // selection, hover and the guided-mode spotlight (everything else recedes)
  createEffect(
    () => ({
      m: map(),
      sel: state.selected ?? "",
      hov: state.hovered ?? "",
      on: !!(state.story || state.journey),
      cine: !!state.story,
      end: isFinale(atlas, state.story),
      ids: [...state.spotlight]
    }),
    ({ m, sel, hov, on, cine, end, ids }) => {
      guided = on;
      cinematic = cine;
      finale = end;
      lit = A.flatMap((a, i) => ((end ? a.kind === "contact" : ids.includes(a.languoid) || (!!a.giver && ids.includes(a.giver))) ? [i] : []));
      if (!m) return;
      // guided modes spotlight their languoids; otherwise a selection lights its path to the roots
      const spot = on ? ids : sel ? [sel, ...ancestors(atlas, sel).map(a => a.l.id)] : [];
      // at the end nothing recedes: the threads of contact are lit and every family shines
      syncFlags(m, sel, hov, new Set(spot));
      if (end) for (const i of lit) put(m, "arcs", i, aState[i], { foc: 1 });
    }
  );

  // the light of the age
  createEffect(
    () => ({ m: map(), light: ageLight(state.story?.chapter) }),
    ({ m, light }) => {
      if (!m) return;
      m.setPaintProperty("ocean", "background-color", light.ocean);
      m.setPaintProperty("land", "fill-color", light.land);
      m.setPaintProperty("coast", "line-color", light.coast);
      m.setPaintProperty("coast", "line-opacity", light.shine);
    }
  );

  // Camera: keep the globe centred in the space the docked tree and panel leave free,
  // and fly to the selection whenever it (or the focus tick) changes.
  let lastTick = -1;
  createEffect(
    () => {
      const wide = !narrow();
      const dock = wide && state.treeOpen && !state.treeExpanded ? Math.min(430, window.innerWidth * 0.34) + 20 : 0;
      const isGuided = !!(state.story || state.journey);
      const panel = wide && state.selected ? Math.min(460, window.innerWidth * 0.36) + 20 : 0;
      const h = window.innerHeight;
      // guided modes keep the tree out of the way and a caption card at the bottom;
      // on a phone the page is a bottom sheet, so the globe uses the space above it
      const left = dock;
      const sheet = !wide && state.selected ? (state.sheetFull ? h - 70 : h * 0.46 + 110) : 0;
      const bottom = Math.max(sheet, isGuided ? (wide ? 330 : Math.min(h * 0.64, 452)) : wide ? 130 : 120);
      const beat = state.story ? atlas.story?.chapters[state.story.chapter]?.beats[state.story.beat] : undefined;
      // (a short, narrow screen has no room for it: global.css hides it there too)
      const quoted = !!beat && !state.selected && (window.innerWidth >= COLUMNS_MIN || h > 740) && !!pickSpecimen(atlas, beat);
      // a story step stands either side of the globe when there is room, otherwise above and below it
      const w = window.innerWidth;
      const columns = !!state.story && state.story.beat >= 0 && !state.selected && !dock && w >= COLUMNS_MIN;
      return {
        m: map(),
        tick: state.focusTick,
        id: state.selected,
        spot: [...state.spotlight],
        isGuided,
        inStory: !!state.story,
        padding: columns ? { left: quoteColumn(w), right: cardColumn(w), top: 90, bottom: 160 } : { left, right: panel, top: quoted ? 255 : 70, bottom }
      };
    },
    ({ m, tick, id, spot, isGuided, inStory, padding }) => {
      if (!m) return;
      if (tick === lastTick) {
        if (ride) {
          ride.pad1 = padding;
          return;
        }
        m.easeTo({ padding, duration: reducedMotion ? 0 : 700 });
        return;
      }
      lastTick = tick;
      ride = null;
      yielded = false;
      const level = isGuided || levelNext ? { pitch: 0, bearing: 0 } : {};
      levelNext = false;
      const duration = reducedMotion ? 0 : isGuided ? 2800 : undefined;
      const point = id ? atlas.nodes.get(id)?.point : null;
      if (point || spot.length || isGuided) stopIdle();
      if (point) {
        const target = { center: [point.lng, point.lat] as [number, number], zoom: Math.max(m.getZoom(), 3.1), padding, ...level };
        if (reducedMotion) m.jumpTo(target);
        else m.flyTo({ ...target, speed: 0.7, curve: 1.5, essential: false });
        return;
      }
      const pts = spot.map(s => atlas.nodes.get(s)?.point).filter((p): p is { lat: number; lng: number } => !!p);
      // room for the points and their labels between the caption, the header and the docks
      const box = m.getContainer();
      const halfW = Math.max(90, (box.clientWidth - padding.left - padding.right) / 2 - 60);
      const halfH = Math.max(45, (box.clientHeight - padding.top - padding.bottom) / 2 - 60);
      const view = pts.length ? frameCamera(pts, halfW, halfH, pts.length > 1 ? 3.6 : 3.3) : null;
      if (view && inStory && !reducedMotion) {
        const from = m.getCenter();
        // one language: arrive along the thread from its ancestor's homeland, if the data has one
        const thread = spot.length === 1 ? A.find(a => a.kind === "lineage" && a.languoid === spot[0])?.coords : undefined;
        const pad = m.getPadding();
        m.stop();
        ride = {
          path: travelPath([from.lng, from.lat], view.center, thread),
          start: performance.now(),
          ms: RIDE_MS,
          z0: m.getZoom(),
          z1: view.zoom,
          dip: Math.min(1, from.distanceTo(maplibregl.LngLat.convert(view.center)) / 8e6),
          pitch: m.getPitch(),
          bearing: m.getBearing(),
          pad0: { left: pad.left ?? 0, right: pad.right ?? 0, top: pad.top ?? 0, bottom: pad.bottom ?? 0 },
          pad1: padding
        };
      } else if (view) {
        m.flyTo({ ...view, pitch: 0, bearing: 0, padding, duration, essential: true });
      } else if (isGuided) {
        // a chapter opening: pull back to see the whole world
        m.easeTo({ zoom: narrow() ? homeZoom() - 0.1 : 1.7, pitch: 0, bearing: 0, padding, duration: duration ?? 2000 });
      }
    }
  );

  // floating labels: languages alive in the current year, in their own script when known.
  // The memo yields a joined id string so playback only touches the DOM when the set changes.
  const zoomedIn = createMemo(() => zoom() > 2.6);
  const labelKey = createMemo(() => {
    const y = epoch();
    const close = zoomedIn();
    const sel = state.selected;
    const ids: string[] = [];
    // in a guided mode only the spotlight speaks
    if (state.story || state.journey) {
      // labels sit at a homeland; branches (groups) have none, so they are never labelled
      const placeable = (id: string) => !!atlas.nodes.get(id)?.l.homeland;
      for (const id of state.spotlight) if (placeable(id)) ids.push(id);
      if (sel && placeable(sel) && !ids.includes(sel)) ids.push(sel);
      return ids.join("|");
    }
    for (const n of atlas.nodes.values()) {
      if (!n.point || !n.l.homeland) continue;
      const show = n.l.id === sel || (aliveAt(n, y) && (close || n.l.works.length > 0 || n.parent === null));
      if (show) ids.push(n.l.id);
    }
    return ids.join("|");
  });

  const markers = new Map<string, maplibregl.Marker>();

  /** Greedy screen-space declutter: higher-priority labels claim space first. */
  let selectedId: string | null = null;
  let hoveredId: string | null = null;
  const priority = (id: string) => {
    if (id === selectedId) return 1e9;
    if (id === hoveredId) return 1e8;
    const n = atlas.nodes.get(id)!;
    return n.l.works.length * 1000 + (n.parent ? 0 : 500) + n.l.story.length * 10 - n.depth;
  };
  // Batched: all reads first (one layout flush), then only the class changes that are needed.
  // While the globe moves it runs at most every 150 ms; markers move as a group, so overlaps
  // barely change between passes.
  let declutterQueued = false;
  let lastDeclutter = 0;
  const hidden = new Set<string>();
  const declutter = (force = false) => {
    if (declutterQueued) return;
    const wait = force ? 0 : Math.max(0, 150 - (performance.now() - lastDeclutter));
    declutterQueued = true;
    setTimeout(
      () =>
        requestAnimationFrame(() => {
          declutterQueued = false;
          lastDeclutter = performance.now();
          const ids = [...markers.keys()].sort((x, y) => priority(y) - priority(x));
          const rects = ids.map(id => markers.get(id)!.getElement().getBoundingClientRect());
          const placed: DOMRect[] = [];
          const pad = 2;
          const nextHidden = new Set<string>();
          ids.forEach((id, i) => {
            const r = rects[i];
            const hit = placed.some(p => r.left < p.right + pad && r.right > p.left - pad && r.top < p.bottom + pad && r.bottom > p.top - pad);
            if (hit && id !== selectedId) nextHidden.add(id);
            else if (r.width) placed.push(r);
          });
          for (const id of ids) {
            const want = nextHidden.has(id);
            if (want !== hidden.has(id)) markers.get(id)!.getElement().classList.toggle("is-hidden", want);
          }
          hidden.clear();
          for (const id of nextHidden) hidden.add(id);
        }),
      wait
    );
  };

  const makeMarker = (id: string, m: maplibregl.Map) => {
    const n = atlas.nodes.get(id)!;
    const el = document.createElement("button");
    el.className = "map-label" + (n.l.kind === "proto" ? " is-proto" : "");
    el.style.setProperty("--c", atlas.colors.get(n.rootId) ?? "#e8c170");
    const name = document.createElement("span");
    name.className = "map-label-name";
    name.textContent = n.l.name;
    el.appendChild(name);
    if (n.l.nativeName && n.l.nativeName !== n.l.name) {
      const nat = document.createElement("span");
      nat.className = "map-label-native";
      nat.style.fontFamily = fontFor(n.l.nativeScript);
      nat.textContent = n.l.nativeName;
      el.appendChild(nat);
    }
    el.addEventListener("click", ev => {
      ev.stopPropagation();
      window.dispatchEvent(new CustomEvent("globe-interact", { detail: { tap: true } }));
      actions.visit(id);
    });
    el.addEventListener("mouseenter", () => actions.hover(id));
    el.addEventListener("mouseleave", () => actions.hover(null));
    return new maplibregl.Marker({ element: el, anchor: "top", offset: [0, 8], opacityWhenCovered: "0" })
      .setLngLat([n.l.homeland!.lng, n.l.homeland!.lat])
      .addTo(m);
  };

  createEffect(
    () => ({ m: map(), key: labelKey() }),
    ({ m, key }) => {
      if (!m) return;
      const want = new Set(key ? key.split("|") : []);
      for (const [id, mk] of markers)
        if (!want.has(id)) {
          mk.remove();
          markers.delete(id);
          hidden.delete(id);
        }
      for (const id of want) if (!markers.has(id)) markers.set(id, makeMarker(id, m));
      declutter(true);
    }
  );
  createEffect(
    () => ({ key: labelKey(), sel: state.selected, hov: state.hovered }),
    ({ sel, hov }) => {
      selectedId = sel;
      hoveredId = hov;
      declutter(true);
      for (const [id, mk] of markers) {
        const el = mk.getElement();
        el.classList.toggle("is-selected", id === sel);
        el.classList.toggle("is-hovered", id === hov);
      }
    }
  );

  return (
    <>
      <div class="stars" ref={el => (stars = el)} aria-hidden="true" />
      <div class="globe" ref={el => (container = el)} aria-label="Globe of the world's languages" />
      <div class="globe-ctrls glass" role="group" aria-label="Globe controls">
        <IconButton icon="zoom-in" label="Zoom in" onClick={() => controls.zoomIn()} />
        <IconButton icon="zoom-out" label="Zoom out" onClick={() => controls.zoomOut()} />
        <IconButton icon="recenter" label="Recentre" onClick={() => controls.home()} />
      </div>
    </>
  );
}
