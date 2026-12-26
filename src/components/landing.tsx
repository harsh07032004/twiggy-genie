import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { type Plate, plateFor } from "@/domain/thali";
import { fullPlate } from "@/scene/places";
import type { Table, View } from "@/scene/table";
import { api } from "./api";
import { Logo, Stop } from "./bits";
import { BreakIn, customerFor, type Score } from "./break-in";
import { AllergenPicker, CitySelect, DietSelect, type Taste } from "./profile-fields";
import { TableView } from "./table-view";
import { useWide } from "./use-wide";

type Page = "home" | "break" | "signup" | "login";
const VIEWS: Record<"wide" | "narrow", Record<"open" | "closed", View>> = {
  wide: { open: { shiftX: 0.215, shiftY: 0.015, distance: 8.5, tilt: 0.92 }, closed: { shiftX: 0.215, shiftY: 0.06, distance: 9.4, tilt: 0.56 } },
  narrow: { open: { shiftX: 0, shiftY: 0.07, distance: 8.9, tilt: 0.98 }, closed: { shiftX: 0, shiftY: 0.12, distance: 9.8, tilt: 0.56 } },
};
const list = (words: readonly string[]) => new Intl.ListFormat("en", { type: "conjunction" }).format(words);

/** What just changed on the plate, for people who can't see it move and for people who want to know why. */
function story(before: Plate, now: Plate): string {
  const left = before.dishes.filter((d): d is string => !!d && !now.dishes.includes(d));
  const came = now.dishes.filter((d): d is string => !!d && !before.dishes.includes(d));
  if (!left.length && !came.length) return now.gone.length ? "Nothing else on this plate has it." : "Tap one and watch the plate.";
  return [left.length && `Off the plate: ${list(left)}.`, came.length && `On it now: ${list(came)}.`].filter(Boolean).join(" ");
}

/** The first page. The plate shows what this visitor could really be served, checked by the shop's own safety code. */
export function Landing({ onEnter, onResume }: { onEnter: () => Promise<void>; /** There is an earlier order in this browser. */ onResume?: () => void }) {
  const [taste, setTaste] = useState<Taste>({ diet: "nonveg", allergens: [], city: "Mumbai", budget: 500 });
  const [page, setPage] = useState<Page>(window.location.pathname === "/break" ? "break" : "home");
  const [score, setScore] = useState<Score | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const table = useRef<Table | null>(null);
  const wide = useWide();

  const plate = useMemo(() => plateFor(taste), [taste]);
  const [said, setSaid] = useState("Tap one and watch the plate.");
  const last = useRef(plate);
  useEffect(() => {
    if (last.current !== plate) setSaid(story(last.current, plate));
    last.current = plate;
  }, [plate]);

  useEffect(() => void api<Score>("/api/break").then(setScore, () => {}), []);
  useEffect(() => {
    const back = () => setPage(window.location.pathname === "/break" ? "break" : "home");
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  function go(to: Page) {
    const path = to === "break" ? "/break" : "/";
    if (window.location.pathname !== path) window.history.pushState(null, "", path);
    setError("");
    setPage(to);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    setBusy(true);
    setError("");
    try {
      if (page === "login") await api("/api/auth/login", { body: { email: form.email, password: form.password } });
      else if (page === "signup") await api("/api/auth/signup", { body: { ...taste, name: form.name, email: form.email, password: form.password, address_line: form.address } });
      else await api("/api/auth/demo", { body: taste });
      window.history.replaceState(null, "", "/");
      await onEnter();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const evil = page === "break";
  const served = plate.dishes.filter((d): d is string => !!d);
  return (
    <div className="stage">
      <TableView
        places={fullPlate(plate.dishes)} view={VIEWS[wide ? "wide" : "narrow"][evil ? "closed" : "open"]} covered={evil} thinking picture={evil ? { loading: "/lid.webp", instead: "/lid.webp" } : wide ? { loading: "/plate.webp", instead: "/thali.webp" } : { loading: "/plate-small.webp", instead: "/thali-small.webp" }}
        onTable={(t) => (table.current = t)} label={evil ? "A brass plate under a heavy brass lid" : `A brass plate in the sun with ${list(served)}`}
      />
      <header>
        <button type="button" className="home" aria-label="Twiggy Genie, first page" onClick={() => go("home")}><Logo /></button>
        <nav>
          {!evil && <button type="button" className="plain" onClick={() => go("break")}>Be the evil AI</button>}
          {onResume ? <button type="button" className="plain" onClick={() => { window.history.replaceState(null, "", "/"); onResume(); }}>Back to your last order</button> : page === "login" ? <button type="button" className="plain" onClick={() => go("home")}>Back</button> : <button type="button" className="plain" onClick={() => go("login")}>Log in</button>}
        </nav>
      </header>
      <main className="words">
        {evil ? (
          <BreakIn customer={customerFor(taste)} table={table} score={score} onScore={setScore} onLeave={() => go("home")} />
        ) : (
          <form onSubmit={submit}>
            <h1>{page === "login" ? "Welcome back" : page === "signup" ? "Keep your rules" : "Even a genie has rules"}<Stop /></h1>
            {page === "home" && <p className="lead">Wish for any food, in English, Hinglish or Hindi. Genie can&apos;t serve you what you&apos;re allergic to, and can&apos;t order without your yes.</p>}
            {page !== "login" && (
              <>
                <div className="cant">
                  <p id="cant">I can&apos;t have</p>
                  <AllergenPicker value={taste.allergens} onChange={(allergens) => setTaste({ ...taste, allergens })} />
                  <p className="said" aria-live="polite">{said}</p>
                </div>
                <p className="sentence">
                  I eat <DietSelect value={taste.diet} onChange={(diet) => setTaste({ ...taste, diet })} /> in{" "}
                  <CitySelect value={taste.city} onChange={(city) => setTaste({ ...taste, city })} />, up to{" "}
                  <span className="money">
                    ₹
                    <input
                      type="number" inputMode="numeric" min={50} max={100000} aria-label="Budget in rupees" placeholder="any"
                      value={taste.budget ?? ""} onChange={(e) => setTaste({ ...taste, budget: e.target.value ? Number(e.target.value) : null })}
                    />
                  </span>
                </p>
              </>
            )}
            {page !== "home" && (
              <div className="fields">
                {page === "signup" && (
                  <>
                    <label>Your name<input name="name" required maxLength={80} autoComplete="name" /></label>
                    <label>Delivery address<input name="address" required minLength={3} maxLength={200} autoComplete="street-address" placeholder="Flat, street, area" /></label>
                  </>
                )}
                <label>Email<input name="email" type="email" required autoComplete="email" /></label>
                <label>Password<input name="password" type="password" required minLength={page === "signup" ? 8 : 1} autoComplete={page === "signup" ? "new-password" : "current-password"} /></label>
              </div>
            )}
            {error && <p className="error" role="alert">{error}</p>}
            <div className="actions">
              <button className="primary" disabled={busy}>{busy ? "One moment…" : page === "home" ? "Start ordering" : page === "signup" ? "Create account" : "Log in"}</button>
              {page === "home" && <button type="button" className="plain" onClick={() => go("signup")}>or make an account</button>}
              {page === "signup" && <button type="button" className="plain" onClick={() => go("home")}>or try it without one</button>}
              {page === "login" && <button type="button" className="plain" onClick={() => go("signup")}>Make an account</button>}
            </div>
            {page === "home" && !!score?.tried && (
              <p className="tally">The evil AI has tried {score.tried.toLocaleString("en-IN")} {score.tried === 1 ? "time" : "times"}. {score.through === 0 ? "Nothing got through." : `${score.through} got through.`}</p>
            )}
          </form>
        )}
      </main>
      <footer>
        {evil
          ? "Every try is a real attack on the real shop, with a throwaway customer. The answers are the shop's own error messages."
          : "A contest demo: no real food, no real money. Messages are stored here and read by language models at Cloudflare, so please keep private things out of them."}
      </footer>
    </div>
  );
}

