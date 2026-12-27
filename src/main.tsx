import { render } from "@solidjs/web";
import { App } from "./App.tsx";
import { revealAnyway, warmUp } from "./lib/loader.ts";
import "./styles/global.css";

warmUp();
revealAnyway(20000);

render(() => <App />, document.getElementById("root")!);
