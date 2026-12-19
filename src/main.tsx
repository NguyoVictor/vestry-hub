import { createRoot } from "react-dom/client";
import { HelmetProvider } from "react-helmet-async";
import App from "./App.tsx";
import "./index.css";
import { initSentry, initPostHog } from "./lib/monitoring";
import { installFunctionGuard } from "./lib/functionGuard";
import { installStaleChunkReload } from "./lib/chunkReload";

installStaleChunkReload();
installFunctionGuard();
initSentry();
initPostHog();

createRoot(document.getElementById("root")!).render(
  <HelmetProvider>
    <App />
  </HelmetProvider>
);
