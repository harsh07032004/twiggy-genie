import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { api, type Group, type Profile } from "./api";
import { AllergenPicker, CitySelect, DietSelect, type Taste } from "./profile-fields";

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} onClose={onClose} onClick={(e) => e.target === ref.current && ref.current?.close()} aria-label={title}>
      <div className="dialog-body">
        <header><h2>{title}</h2><button type="button" className="plain" onClick={() => ref.current?.close()}>Close</button></header>
        {children}
      </div>
    </dialog>
  );
}

function Copy({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" className="secondary" onClick={() => navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800); })}>
      {copied ? "Copied" : label}
    </button>
  );
}

export function ProfileDialog({ profile, onSaved, onClose, onLogout }: { profile: Profile; onSaved: (p: Profile) => void; onClose: () => void; onLogout: () => void }) {
  const [taste, setTaste] = useState<Taste>(profile);
  const [error, setError] = useState("");
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const budget = String(form.get("budget"));
    try {
      const sameCity = taste.city === profile.city;
      const { profile: saved } = await api<{ profile: Profile }>("/api/profile", {
        method: "PUT",
        body: {
          name: form.get("name"), address_line: form.get("address"), budget: budget ? Number(budget) : null,
          diet: taste.diet, allergens: taste.allergens, city: taste.city, ...(sameCity ? { lat: profile.lat, lng: profile.lng } : {}),
        },
      });
      onSaved(saved);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Dialog title="Your profile" onClose={onClose}>
      <form className="fields" onSubmit={save}>
        <label>Name<input name="name" defaultValue={profile.name} required maxLength={80} /></label>
        <label>Delivery address<input name="address" defaultValue={profile.address_line} required minLength={3} maxLength={200} /></label>
        <label>City<CitySelect value={taste.city} onChange={(city) => setTaste({ ...taste, city })} /></label>
        <label>I eat<DietSelect value={taste.diet} onChange={(diet) => setTaste({ ...taste, diet })} /></label>
        <label>Budget per order (₹)<input name="budget" type="number" min={50} max={100000} defaultValue={profile.budget ?? ""} placeholder="No limit" /></label>
        <div className="wide"><span>Never give me</span><AllergenPicker value={taste.allergens} onChange={(allergens) => setTaste({ ...taste, allergens })} /></div>
        {error && <p className="error wide" role="alert">{error}</p>}
        <div className="actions wide"><button className="primary">Save profile</button><button type="button" className="plain" onClick={onLogout}>{profile.is_guest ? "Leave" : "Log out"}</button></div>
      </form>
    </Dialog>
  );
}

export function ConnectDialog({ onKey, onClose }: { onKey: () => void; onClose: () => void }) {
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const url = `${window.location.origin}/mcp`;
  const config = JSON.stringify({ mcpServers: { twiggy: { command: "npx", args: ["-y", "mcp-remote", url, "--header", `Authorization:Bearer ${token}`] } } }, null, 2);
  const cursor = JSON.stringify({ mcpServers: { twiggy: { url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2);
  return (
    <Dialog title="Order with your own AI" onClose={onClose}>
      <p>Order from any assistant that supports MCP. Your diet, allergies and confirmations work the same there. Keep this page open, and what it orders lands on your plate here.</p>
      {!token ? (
        <button type="button" className="primary" onClick={() => api<{ token: string }>("/api/tokens", { method: "POST" }).then((r) => { setToken(r.token); onKey(); }, (e) => setError(e.message))}>Create my key</button>
      ) : (
        <>
          <p>This key is shown only once. Anyone who has it can order as you, so keep it private.</p>
          <div className="copyrow"><code>{token}</code><Copy text={token} label="Copy key" /></div>
          <h3>Desktop assistants</h3>
          <p>Add this to the app&apos;s MCP config file:</p>
          <pre>{config}</pre><Copy text={config} label="Copy config" />
          <h3>Cursor</h3>
          <p>In <code>.cursor/mcp.json</code>:</p>
          <pre>{cursor}</pre><Copy text={cursor} label="Copy config" />
          <h3>MCP Inspector</h3>
          <p>Transport: Streamable HTTP. URL: <code>{url}</code>. Add the key as the bearer token.</p>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </Dialog>
  );
}

export function GroupDialog({ group, onChange, onClose }: { group: Group; onChange: (g: Group) => void; onClose: () => void }) {
  const [error, setError] = useState("");
  const act = (method: "POST" | "DELETE") => api<{ group: Group }>("/api/group", { method }).then((r) => onChange(r.group), (e) => setError(e.message));
  const link = group ? `${window.location.origin}/g/${group.id}` : "";
  return (
    <Dialog title="Order with friends" onClose={onClose}>
      {!group ? (
        <>
          <p>Share a link and friends can add dishes to your ticket. Everyone&apos;s allergies apply to the whole order, and only you can place it.</p>
          <button type="button" className="primary" onClick={() => act("POST")}>Create a link</button>
        </>
      ) : (
        <>
          <div className="copyrow"><code>{link}</code><Copy text={link} label="Copy link" /></div>
          {group.guests.length ? (
            <ul className="guests">
              {group.guests.map((g, i) => (
                <li key={i}>
                  <b>{[g.name, ...(g.diet === "nonveg" ? [] : [g.diet]), ...g.allergens.map((a) => `no ${a.replace("_", " ")}`)].join(", ")}</b>
                  <span className="small">{g.added.length ? g.added.map((a) => `${a.quantity} × ${a.name}`).join(", ") : "Hasn't added anything yet"}</span>
                </li>
              ))}
            </ul>
          ) : <p>Nobody has joined yet.</p>}
          <button type="button" className="plain danger" onClick={() => act("DELETE")}>End group order</button>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </Dialog>
  );
}
