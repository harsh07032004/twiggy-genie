"use client";

import { useState } from "react";
import { type Preview, rupees, type SearchResult } from "./api";
import { Spice, VegMark } from "./bits";

export type Step = { id: string; name: string; args: unknown; state: "running" | "ok" | "refused"; summary: string; result?: unknown; ms?: number };
export type Message =
  | { id: number; role: "user" | "update"; text: string }
  | {
      id: number; role: "genie"; text: string; steps: Step[]; working: boolean;
      preview?: Preview; again?: boolean; options?: ReturnType<typeof optionsIn>; meta?: string; corrected?: boolean;
    };

const STEP_WORDS: Record<string, [string, string]> = {
  search_restaurants: ["Searching", "Searched"],
  get_menu: ["Reading the menu", "Read the menu"],
  add_to_cart: ["Adding to your ticket", "Added to ticket"],
  update_cart_item: ["Changing your ticket", "Changed ticket"],
  view_cart: ["Checking your ticket", "Checked ticket"],
  preview_order: ["Preparing the preview", "Previewed"],
  place_order: ["Placing the order", "Order step"],
  track_order: ["Finding your order", "Found order"],
  cancel_order: ["Cancelling", "Cancelled"],
};
const ORDINALS = ["first", "second", "third", "fourth"];

export function optionsIn(result: SearchResult) {
  return result.restaurants.flatMap((r) => r.dishes.map((d) => ({ ...d, restaurant: r.name }))).slice(0, 4);
}

export function MessageView({ message, isLast, busy, onSay }: { message: Message; isLast: boolean; busy: boolean; onSay: (text: string) => void }) {
  if (message.role !== "genie") return <li className={message.role === "user" ? "from-user" : "update"}>{message.text}</li>;
  const live = isLast && !busy;
  return (
    <li className="from-genie">
      {message.steps.length > 0 && <Trace steps={message.steps} meta={message.meta} corrected={message.corrected} />}
      {message.text ? <p className="says">{message.text}</p> : message.working && <p className="thinking">{message.steps.some((s) => s.state === "running") ? "" : "Thinking"}</p>}
      {live && message.options && !message.preview && (
        <ul className="options">
          {message.options.map((d, i) => (
            <li key={d.dish_id}>
              <button type="button" onClick={() => onSay(`The ${ORDINALS[i]} one, please`)}>
                <span><VegMark type={d.veg_type} /> <b>{d.name}</b></span>
                <span className="small">{d.restaurant}</span>
                <span className="row"><b>{rupees(d.price)}</b><span>{d.eta_minutes} min</span><Spice level={d.spice_level} /></span>
              </button>
            </li>
          ))}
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

/** Every tool Genie used, in plain words. Opens to the exact input and output. */
function Trace({ steps, meta, corrected }: { steps: Step[]; meta?: string; corrected?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="trace">
      <ol>
        {steps.map((s) => (
          <li key={s.id} className={s.state}>
            <button type="button" aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? null : s.id)}>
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
      {corrected && <p className="meta">Genie&apos;s first draft didn&apos;t match the order data, so it was corrected before you saw it.</p>}
    </div>
  );
}
