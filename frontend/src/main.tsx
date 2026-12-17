import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "@fontsource-variable/manrope";
import "./styles.css";

if (import.meta.env.MODE === "pages" && "serviceWorker" in navigator) {
  const scope = import.meta.env.BASE_URL;
  void navigator.serviceWorker.register(scope + "sw.js", { scope, updateViaCache: "none" }).catch(() => {
    /* Network-only mode is still usable in private browsing. */
  });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
