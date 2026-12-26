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

type Screen = { is: "loading" } | { is: "landing"; waiting?: Initial } | { is: "app"; initial: Initial; key: number } | { is: "error"; message: string };

const OPEN_HERE = "twiggy_open_in_this_tab";

function App() {
  const [screen, setScreen] = useState<Screen>({ is: "loading" });
  const open = useCallback((initial: Initial) => {
    sessionStorage.setItem(OPEN_HERE, "yes");
    setScreen({ is: "app", initial, key: Date.now() });
  }, []);
  const load = useCallback(async () => {
    try {
      const me = await api<Initial | { profile: null }>("/api/me");
      if (!me.profile) return setScreen({ is: "landing" });
      // Someone with an account goes straight in, and so does a reload. A guest who comes back starts on the first page,
      // with a way back to the old order. /break is always the evil AI page.
      const straightIn = window.location.pathname !== "/break" && (!me.profile.is_guest || sessionStorage.getItem(OPEN_HERE));
      if (straightIn) open(me);
      else setScreen({ is: "landing", waiting: me });
    } catch (e) {
      setScreen({ is: "error", message: (e as Error).message });
    }
  }, [open]);
  /** They just pressed "Start ordering" or logged in. */
  const enter = useCallback(() => {
    sessionStorage.setItem(OPEN_HERE, "yes");
    return load();
  }, [load]);
  useEffect(() => void load(), [load]);

  if (screen.is === "app") return <GenieApp key={screen.key} initial={screen.initial} onLeave={load} />;
  if (screen.is === "landing") return <Landing onEnter={enter} onResume={screen.waiting && (() => open(screen.waiting!))} />;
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
