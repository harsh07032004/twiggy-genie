import { useState } from "react";
import type { Panel } from "@/agent/vote";
import { type Preview, rupees, type SearchResult } from "./api";
import { Spice, VegMark } from "./bits";

export type Step = { id: string; name: string; args: unknown; state: "running" | "ok" | "refused"; summary: string; result?: unknown; ms?: number };
export type Message =
  | { id: number; role: "user" | "update"; text: string }
  | {
      id: number; role: "genie"; text: string; steps: Step[]; working: boolean;
      panel?: Panel; preview?: Preview; again?: boolean; found?: ReturnType<typeof dishesIn>;
      choices?: { label: string; say: string }[]; meta?: string; corrected?: boolean;
    };

const STEP_WORDS: Record<string, [string, string]> = {
  search_restaurants: ["Searching", "Searched"],
  get_menu: ["Reading the menu", "Read the menu"],
  add_to_cart: ["Adding to your ticket", "Added to ticket"],
  update_cart_item: ["Changing your ticket", "Changed ticket"],
  view_cart: ["Checking your ticket", "Checked ticket"],
  preview_order: ["Preparing the preview", "Previewed"],
  place_order: ["Asking the shop", "Asked the shop"],
  track_order: ["Finding your order", "Found order"],
  cancel_order: ["Cancelling", "Cancelled"],
};

const FIELD_WORDS: Record<string, string> = {
  act: "what you want", dishes: "the dish", target: "which dish on your ticket", cravings: "the taste", cuisine: "the cuisine", restaurant: "the restaurant",
  max_price: "the price limit", max_minutes: "the time limit", avoid: "an allergy", usual: "your usual", option: "which option", quantity: "how many",
};

export function dishesIn(result: SearchResult) {
  return result.restaurants.flatMap((r) => r.dishes.map((d) => ({ ...d, restaurant: r.name })));
}

export function MessageView({ message, isLast, busy, onSay }: { message: Message; isLast: boolean; busy: boolean; onSay: (text: string, shown?: string) => void }) {
  if (message.role !== "genie") return <li className={message.role === "user" ? "from-user" : "update"}>{message.text}</li>;
  const live = isLast && !busy;
  return (
    <li className="from-genie">
      {(message.panel || message.steps.length > 0) && <Trace panel={message.panel} steps={message.steps} meta={message.meta} corrected={message.corrected} />}
      {message.text ? <p className="says">{message.text}</p> : message.working && <p className="thinking">{message.steps.some((s) => s.state === "running") ? "" : "Thinking"}</p>}
      {live && message.choices && !message.preview && (
        <ul className="options">
          {message.choices.map((c) => {
            const d = message.found?.find((x) => c.label.startsWith(`${x.name} from ${x.restaurant}`));
            return (
              <li key={c.say}>
                {d ? (
                  <button type="button" onClick={() => onSay(c.say, d.name)}>
                    <span><VegMark type={d.veg_type} /> <b>{d.name}</b></span>
                    <span className="small">{d.restaurant}</span>
                    <span className="row"><b>{rupees(d.price)}</b><span>{d.eta_minutes} min</span><Spice level={d.spice_level} /></span>
                  </button>
                ) : <button type="button" className="plainly" onClick={() => onSay(c.say, c.label)}>{c.label}</button>}
              </li>
            );
          })}
        </ul>
      )}
      {message.preview && <PreviewCard preview={message.preview} />}
      {live && (message.preview || message.again) && (
        <div className="confirm">
          <button type="button" className="primary" onClick={() => onSay(message.again ? "Yes, confirm the order" : "Yes, place the order")}>{message.again ? "Yes, I'm sure" : "Yes, place it"}</button>
          <button type="button" className="secondary" onClick={() => onSay("Not now")}>Not yet</button>
        </div>
      )}
    </li>
  );
}

function PreviewCard({ preview }: { preview: Preview }) {
  return (
    <div className="preview">
      <h3>{preview.restaurant.name}</h3>
      <ul>
        {preview.items.map((i) => (
          <li key={i.dish_id}><VegMark type={i.veg_type} /><span className="dish">{i.quantity} × {i.name}</span><span className="price">{rupees(i.line_total)}</span></li>
        ))}
      </ul>
      <p className="sum"><span>To {preview.deliver_to}, about {preview.eta_minutes} min</span><b>{rupees(preview.total)}</b></p>
      {preview.warnings.map((w) => <p key={w} className="warn">{w}</p>)}
    </div>
  );
}

/** What Genie heard, and every tool it used, in plain words. Each line opens to the details. */
function Trace({ panel, steps, meta, corrected }: { panel?: Panel; steps: Step[]; meta?: string; corrected?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const toggle = (id: string) => setOpen(open === id ? null : id);
  return (
    <div className="trace">
      <ol>
        {panel && (
          <li className="heard">
            <button type="button" aria-expanded={open === "heard"} onClick={() => toggle("heard")}>
              <span className="what">Heard</span>
              <span className="summary">{panel.heard}</span>
            </button>
            {open === "heard" && <Heard panel={panel} />}
          </li>
        )}
        {steps.map((s) => (
          <li key={s.id} className={s.state}>
            <button type="button" aria-expanded={open === s.id} onClick={() => toggle(s.id)}>
              <span className="what">{s.state === "refused" ? "Not allowed" : (STEP_WORDS[s.name]?.[s.state === "running" ? 0 : 1] ?? s.name)}</span>
              <span className="summary">{s.summary}</span>
            </button>
            {open === s.id && (
              <pre tabIndex={0}>{`${s.name}(${JSON.stringify(s.args, null, 1)})\n→ ${s.ms ?? "…"} ms\n${JSON.stringify(s.result, null, 1) ?? ""}`}</pre>
            )}
          </li>
        ))}
      </ol>
      {open && meta && <p className="meta">{meta}</p>}
      {corrected && <p className="meta">Genie&apos;s first draft didn&apos;t match the shop&apos;s data, so it was corrected before you saw it.</p>}
    </div>
  );
}

/** The panel vote: who heard what, and how sure the group is. */
function Heard({ panel }: { panel: Panel }) {
  const split = panel.split.length > 0;
  return (
    <div className="panel">
      <table>
        <tbody>
          {panel.readers.map((r) => (
            <tr key={r.name} className={r.state === "read" ? "" : "idle"}>
              <th scope="row">{r.name}</th>
              <td>{r.state === "read" ? r.heard : r.state}</td>
              <td>{r.state === "read" && r.name !== "rules" ? `${(r.ms / 1000).toFixed(1)} s` : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="small">
        {panel.by === "code"
          ? "This only has one possible meaning, so no language model was asked."
          : split
            ? `They disagreed about ${panel.split.map((f) => FIELD_WORDS[f.field] ?? f.field).join(" and ")}. The vote is ${Math.round(panel.confidence * 100)}% sure.`
            : `They agree. The vote is ${Math.round(panel.confidence * 100)}% sure.`}
      </p>
    </div>
  );
}
