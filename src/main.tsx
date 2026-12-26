import "@fontsource-variable/archivo";
// Archivo has no Hindi letters, so Mukta writes those.
import "@fontsource/mukta/devanagari-400.css";
import "@fontsource/mukta/devanagari-600.css";
import "@fontsource/spline-sans-mono/400.css";
import "./styles.css";
import { StrictMode, useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api } from "./components/api";
import { GenieApp, type Initial } from "./components/genie-app";
import { GuestPage } from "./components/guest";
import { Landing } from "./components/landing";

type Screen = { is: "loading" } | { is: "landing" } | { is: "app"; initial: Initial; key: number } | { is: "error"; message: string };

function App() {
  const [screen, setScreen] = useState<Screen>({ is: "loading" });
  const load = useCallback(async () => {
    try {
      const me = await api<Initial | { profile: null }>("/api/me");
      setScreen(me.profile ? { is: "app", initial: me, key: Date.now() } : { is: "landing" });
    } catch (e) {
      setScreen({ is: "error", message: (e as Error).message });
    }
  }, []);
  useEffect(() => void load(), [load]);

  if (screen.is === "app") return <GenieApp key={screen.key} initial={screen.initial} onLeave={load} />;
  if (screen.is === "landing") return <Landing onEnter={load} />;
  if (screen.is === "error") {
    return (
      <div className="guest-page">
        <main className="guest">
          <p className="error" role="alert">{screen.message}</p>
          <div className="actions"><button type="button" className="primary" onClick={load}>Try again</button></div>
        </main>
      </div>
    );
  }
  return null;
}

const groupId = /^\/g\/([\w-]+)\/?$/.exec(window.location.pathname)?.[1];
createRoot(document.getElementById("root")!).render(<StrictMode>{groupId ? <div className="guest-page"><GuestPage groupId={groupId} /></div> : <App />}</StrictMode>);
