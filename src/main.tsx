import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import AuthGate from "./AuthGate";
import Shell from "./shell/Shell";
import { TAB } from "./shell/bridge";
import { DialogProvider } from "./components/Dialog";
// Bundled with the app (no CDN), so the purchase screens look the same on every machine.
import "@fontsource-variable/inter/wght.css";
import "@fontsource-variable/ibm-plex-sans/wght.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/ibm-plex-mono/600.css";
import "./index.css";
import { installDragResize } from "./lib/dragResize";
import { initReportRowSelection } from "./lib/reportRowSelection";
import { perfMark } from "./lib/logger"; // TEMP-PERF

perfMark("js-loaded"); // TEMP-PERF

installDragResize();
initReportRowSelection();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <DialogProvider>
      <AuthGate>{TAB ? <App /> : <Shell />}</AuthGate>
    </DialogProvider>
  </React.StrictMode>,
);
