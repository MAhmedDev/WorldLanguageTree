import { Errored, Loading, Show, createEffect, createMemo, createSignal, onSettled } from "solid-js";
import { loadAtlas, type LoadedAtlas } from "./data/load.ts";
import { AtlasContext, createAtlasState, useAtlas } from "./state/atlas.tsx";
import { GlobeMap } from "./map/GlobeMap.tsx";
import { TimeRiver } from "./timeline/TimeRiver.tsx";
import { Chronicle } from "./timeline/Chronicle.tsx";
import { LanguageTree } from "./tree/LanguageTree.tsx";
import { LanguagePanel } from "./panel/LanguagePanel.tsx";
import { Search } from "./search/Search.tsx";
import { JourneyCaption, JourneyList, goToStep, journeyBack, journeyNext } from "./journeys/Journeys.tsx";
import { StoryMode, storyBack, storyGo, storyNext, storyPlayPause } from "./story/StoryMode.tsx";
import { About } from "./pages/About.tsx";
import { Settings } from "./ui/Settings.tsx";
import { chime, setAmbientAge, setAmbientVolume, startAmbient, stopAmbient } from "./lib/sound.ts";
import { isLoading, reveal } from "./lib/loader.ts";
import { ageLight } from "./story/cinematic.ts";
import { tweenYear } from "./lib/tween.ts";

const START_YEAR = -3400;

export function App() {
  const data = createMemo(() => loadAtlas());
  return (
    <Errored
      fallback={(err, reset) => <LoadFailed error={err()} retry={reset} />}
    >
      {/* the loader in index.html covers this wait */}
      <Loading fallback={null}>
        {/* Show reads the async value in a tracked scope, so the context provider below only ever sees resolved data */}
        <Show when={data()} keyed>
          {d => <AtlasRoot data={d} />}
        </Show>
      </Loading>
    </Errored>
  );
}

function LoadFailed(props: { error: unknown; retry: () => void }) {
  onSettled(() => void reveal());
  return (
    <div class="splash">
      <p>The atlas could not load: {String(props.error)}</p>
      <button onClick={() => props.retry()}>Try again</button>
    </div>
  );
}

/** Rendered once per loaded dataset (keyed Show), so the store is created exactly once. */
function AtlasRoot(props: { data: LoadedAtlas }) {
  return (
    <Show when={props.data} keyed>
      {data => (
        <AtlasContext value={createAtlasState(data.atlas, START_YEAR)}>
          <Shell issues={data.issues.filter(i => i.level === "error").length} />
        </AtlasContext>
      )}
    </Show>
  );
}

function Shell(props: { issues: number }) {
  const ctx = useAtlas();
  const { atlas, state, actions } = ctx;
  const [intro, setIntro] = createSignal(true);
  let searchInput: HTMLInputElement | undefined;

  // keyboard shortcuts
  onSettled(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isLoading()) return;
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
      if (e.key === "/" && !typing) {
        searchInput?.focus();
        e.preventDefault();
      } else if (e.key === "Escape" && !typing && !e.defaultPrevented) {
        if (state.aboutOpen) actions.openAbout(false);
        else if (state.journeysOpen) actions.openJourneys(false);
        else if (state.treeExpanded) actions.expandTree(false);
        else if (state.selected) actions.select(null);
        else if (state.story) actions.endStory();
        else if (state.journey) actions.endJourney();
      } else if (typing) return;
      // Space activates whatever interactive element has focus (buttons, folds, links, switches)
      else if (e.key === " " && e.target instanceof Element && e.target.closest("button, summary, a, input, [role=switch], [role=option]")) return;
      else if (e.target instanceof HTMLElement && e.target.closest(".river-track")) return; // the river handles its own arrows
      else if (e.key === " " && !state.journey) {
        // the one operation: play / pause the story (from the intro, Space is "Begin")
        if (intro()) begin("story");
        else storyPlayPause(ctx);
        e.preventDefault();
      } else if ((state.story || state.journey) && (e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === " ")) {
        // stepping by hand pauses the story
        actions.setAutoplay(false);
        const forward = e.key !== "ArrowLeft";
        if (state.story) (forward ? storyNext : storyBack)(ctx);
        else (forward ? journeyNext : journeyBack)(ctx);
        e.preventDefault();
      } else if (e.key.toLowerCase() === "t") actions.toggleTree();
    };
    window.addEventListener("keydown", onKey);
    // spinning or zooming the globe from the intro is choosing to explore
    // (a tap on a language only lifts the intro: the language page sets its own year)
    const onGlobe = (e: Event) => {
      if (!intro()) return;
      if ((e as CustomEvent<{ tap?: boolean }>).detail?.tap) setIntro(false);
      else begin("explore");
    };
    window.addEventListener("globe-interact", onGlobe);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("globe-interact", onGlobe);
    };
  });

  createEffect(
    () => ({ on: state.sound && !!state.story, age: state.story?.chapter ?? 0 }),
    ({ on, age }) => {
      setAmbientAge(age);
      if (on) startAmbient();
      else stopAmbient();
    }
  );
  // a language has been reached
  createEffect(
    () => !!state.story?.arrived && state.story.beat >= 0,
    arrived => {
      if (arrived) chime();
    }
  );
  createEffect(
    // it sinks while the story is paused
    () => (state.muted ? 0 : state.volume * (state.held ? 0.35 : 1)),
    v => setAmbientVolume(v)
  );

  const guided = createMemo(() => !!(state.story || state.journey));

  // while the story plays and nobody is touching anything, the interface steps back
  const [still, setStill] = createSignal(false);
  onSettled(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wake = () => {
      setStill(false);
      clearTimeout(timer);
      timer = setTimeout(() => setStill(true), 3500);
    };
    const events = ["pointermove", "pointerdown", "keydown", "wheel", "focusin"] as const;
    for (const e of events) window.addEventListener(e, wake, { passive: true });
    wake();
    return () => {
      clearTimeout(timer);
      for (const e of events) window.removeEventListener(e, wake);
    };
  });

  const begin = (mode: "story" | "explore" | "journey") => {
    setIntro(false);
    if (mode === "story") {
      storyGo(ctx, 0, -1, 0);
      actions.setAutoplay(true);
    }
    else if (mode === "journey") {
      if (atlas.journeys[0]) goToStep(ctx, atlas.journeys[0].id, 0);
      else actions.openJourneys(true);
    } else void tweenYear(state.year, 1500, actions.setYear, 3000, ctx.reducedMotion);
  };

  return (
    <div
      class={[
        "app",
        {
          "tree-open": state.treeOpen,
          "tree-expanded": state.treeExpanded,
          "panel-open": !!state.selected,
          guided: guided(),
          immersed: still() && !!state.story && state.autoplay && !state.selected,
          "at-intro": intro()
        }
      ]}
      style={{ "--age-glow": ageLight(state.story?.chapter).glow }}
    >
      <GlobeMap />
      <div class="vignette" aria-hidden="true" />

      <header class="topbar">
        <div class="brand">
          <span class="brand-mark" aria-hidden="true" />
          <h1>World Language Tree</h1>
        </div>
        <nav class="tools" aria-label="Tools">
          <Search inputRef={el => (searchInput = el)} />
          <Settings />
        </nav>
      </header>

      <Show when={state.treeOpen}>
        <section class={["tree-dock glass", { expanded: state.treeExpanded }]} aria-label="Language tree">
          <div class="dock-head">
            <span>Tree of time</span>
            <button class="link-btn" onClick={() => actions.expandTree()}>
              {state.treeExpanded ? "Dock" : "Expand"}
            </button>
          </div>
          <LanguageTree />
        </section>
      </Show>

      <LanguagePanel />
      <JourneyCaption />
      <StoryMode />
      <Show when={!intro() && !guided()}>
        <Chronicle />
      </Show>
      <TimeRiver />
      <JourneyList />
      <About />

      <Show when={import.meta.env.DEV && props.issues > 0}>
        <div class="dev-issues">{props.issues} data errors (pnpm check:data)</div>
      </Show>

      <Show when={intro()}>
        <div class="hero">
          <div class="intro-inner">
            <h2 class="intro-title">World Language Tree</h2>
            <p class="intro-lede">The story of human speech, across the globe and through time.</p>
            <button class="intro-begin" onClick={() => begin(atlas.story ? "story" : "explore")}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M8 5.5v13l11-6.5z" />
              </svg>
              <span>{atlas.story ? "Begin the story" : "Begin"}</span>
            </button>
            <div class="intro-alt">
              <button onClick={() => begin("explore")}>or spin the globe and explore</button>
            </div>
          </div>
        </div>
      </Show>
    </div>
  );
}
