import { type FormEvent, useState } from "react";
import { api } from "./api";
import { Logo } from "./bits";
import { AllergenPicker, CitySelect, DietSelect, type Taste } from "./profile-fields";

export function Landing({ onEnter }: { onEnter: () => Promise<void> }) {
  const [taste, setTaste] = useState<Taste>({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
  const [mode, setMode] = useState<"guest" | "signup" | "login">("guest");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    setBusy(true);
    setError("");
    try {
      if (mode === "guest") await api("/api/auth/demo", { body: taste });
      else if (mode === "login") await api("/api/auth/login", { body: { email: form.email, password: form.password } });
      else await api("/api/auth/signup", { body: { ...taste, name: form.name, email: form.email, password: form.password, address_line: form.address } });
      await onEnter();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="landing">
      <header>
        <Logo />
        <button type="button" className="plain" onClick={() => { setMode(mode === "login" ? "guest" : "login"); setError(""); }}>
          {mode === "login" ? "Back" : "Log in"}
        </button>
      </header>
      <form onSubmit={submit}>
        <h1>{mode === "login" ? "Welcome back." : "Ask for food. Get exactly that."}</h1>
        {mode !== "login" && (
          <div className="sentence">
            <p>
              I eat <DietSelect value={taste.diet} onChange={(diet) => setTaste({ ...taste, diet })} />, I&apos;m in{" "}
              <CitySelect value={taste.city} onChange={(city) => setTaste({ ...taste, city })} />, and I like to spend up to{" "}
              <span className="money">
                ₹
                <input
                  type="number" inputMode="numeric" min={50} max={100000} aria-label="Budget in rupees" placeholder="any"
                  value={taste.budget ?? ""} onChange={(e) => setTaste({ ...taste, budget: e.target.value ? Number(e.target.value) : null })}
                />
              </span>
              .
            </p>
            <p>
              Never give me <AllergenPicker value={taste.allergens} onChange={(allergens) => setTaste({ ...taste, allergens })} />
            </p>
          </div>
        )}
        {mode !== "guest" && (
          <div className="fields">
            {mode === "signup" && (
              <>
                <label>Your name<input name="name" required maxLength={80} autoComplete="name" /></label>
                <label>Delivery address<input name="address" required minLength={3} maxLength={200} autoComplete="street-address" placeholder="Flat, street, area" /></label>
              </>
            )}
            <label>Email<input name="email" type="email" required autoComplete="email" /></label>
            <label>Password<input name="password" type="password" required minLength={mode === "signup" ? 8 : 1} autoComplete={mode === "signup" ? "new-password" : "current-password"} /></label>
          </div>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button className="primary" disabled={busy}>
            {busy ? "One moment…" : mode === "guest" ? "Start ordering" : mode === "signup" ? "Create account" : "Log in"}
          </button>
          {mode === "guest" && <button type="button" className="plain" onClick={() => setMode("signup")}>or save this as an account</button>}
          {mode === "signup" && <button type="button" className="plain" onClick={() => setMode("guest")}>or try it without an account</button>}
          {mode === "login" && <button type="button" className="plain" onClick={() => setMode("signup")}>Create an account</button>}
        </div>
      </form>
      <footer>
        <p>Your diet and allergies are checked by the kitchen&apos;s own rules on every dish, whichever assistant you order with.</p>
        <p>This is a contest demo. No real food is ordered and no money is taken. Your messages are stored here and read by language models at Cloudflare, so please don&apos;t type anything private.</p>
      </footer>
    </main>
  );
}
