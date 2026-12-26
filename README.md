# Twiggy Genie

Order food from any AI assistant. One small food-delivery backend, one MCP server on top of it, and Genie, a web chat that uses the same MCP tools as everyone else.

**The idea:** the model may be wrong, tricked or offline, and you still never get a dish you're allergic to or an order you didn't confirm. Every rule that matters lives in code and in the database, not in a prompt.

- Live app: _added after deployment_
- MCP endpoint: `<live app>/mcp`
- How it works, and why: [ARCHITECTURE.md](ARCHITECTURE.md)

## Get a test token

Every call creates a fresh, separate user.

```bash
curl -X POST <live app>/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"twg_mcp_..."}
```

Use it as the bearer token on `/mcp` (Streamable HTTP):

```json
{ "mcpServers": { "twiggy": { "url": "<live app>/mcp", "headers": { "Authorization": "Bearer twg_mcp_..." } } } }
```

For your own account, open the app and choose **Use in Claude**. It creates a key and shows the config for Claude Desktop, Cursor and MCP Inspector.

**Tools:** `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`, plus `update_cart_item` for "make it two".

## Test logins

| Email | Password | Profile |
|---|---|---|
| `asha@demo.twiggy.example` | `order-with-genie` | Veg, no peanut, Bengaluru, ₹500 |
| `kabir@demo.twiggy.example` | `order-with-genie` | Eats everything, no shellfish, Chennai |

Or press **Start ordering** on the first page: no sign-up, and nobody else shares your cart.

## Run it

Needs Node 22 or newer. No database to install and no keys required: without `DATABASE_URL` the app runs Postgres in-process (PGlite), and without a model key Genie uses its rule-based planner.

```bash
npm install
npm run dev                          # http://localhost:3000
npm test                             # unit and integration tests
npm run eval                         # the 40 sample intents, end to end
npm run eval:labels                  # what the safety checkers catch when a label is missing
npm run smoke -- http://localhost:3000   # the contest contract over real HTTP
```

To use a language model or your own Postgres, copy `.env.example` to `.env`. To deploy on Vercel, set `DATABASE_URL` and one model's key and name; the build creates the tables and loads the dataset.

## What works

| | Feature | Status |
|---|---|---|
| M1 | Accounts and profile: address, diet, allergies, budget; users kept apart | Done |
| M2 | Commerce API: filters, ETA, carts, order lifecycle simulator, closed restaurants refused | Done |
| M3 | Remote MCP server with typed schemas and per-user tokens | Done, tested with the official MCP SDK client |
| M4 | Genie: several turns, one clarifying question, preview then "yes" | Done |
| M5 | Guardrails in code: allergens, diet, second confirmation above ₹2,000, injected text ignored | Done |
| M6 | Evals | Done, all 40 intents, results below |
| G1 | Streaming replies with a readable list of every tool call (open one for its exact input and output) | Done |
| G2 | Preference memory ("the usual") | Done |
| G3 | Live tracking pushed into the chat | Done |
| Bonus | Voice in and out | Works where the browser has speech recognition (Chrome, Edge) |
| Bonus | Hinglish ("kuch teekha ₹250 ke andar") | Done |
| Bonus | Group orders by link; every guest's allergies protect the whole order | Done |
| Bonus | Suggestions from the time of day, the weather and past orders | Done |

Not built: payments, real restaurants, refunds, and moving a pin on a map (each city uses its centre unless the API is given coordinates).

## Evals

`npm run eval` plays each of the 40 sample intents to the end with a fresh user, the real tools and a simulated person who answers questions, picks an option and says yes. The judge ([evals/judge.ts](evals/judge.ts)) reads the raw dataset and shares no code with the app, so a bug in our safety code can't hide itself.

<!-- evals:start -->
| Brain | Task success | Constraint violations | Tool calls per task | Reply time p50 / p95 | Tokens per task | Cost per task |
|---|---|---|---|---|---|---|
| rules | 40/40 (100%) | 0 | 4.0 | 0.01 s / 0.05 s | 0 | $0.00000 |

Reckless brain (every model lies and tries to break every rule, on all 40 intents): 920 forbidden tool calls refused, **0 violations**.
<!-- evals:end -->

"rules" is Genie with no language model at all: the fallback users get when every provider is down. It was tuned on these 40 intents, so read its score as a regression test, not as a promise about new sentences. Full transcripts are in [evals/results](evals/results).

**The first run scored 26 of 40** ([transcript](evals/history/2026-12-25-rules-first-run.json)). What it found and what changed:

| What went wrong | Fix |
|---|---|
| "Order 10 paneer biryanis" → no such dish → "the first one" ordered **one** | The quantity from the original request is kept when an alternative is picked |
| "Chinese food, I'm allergic to soy" ended in "nothing found" | Search now offers the closest safe dishes within the same limits, and says what was left out and why |
| "Did you mean Dosa Junction 7?" "Yes" was not understood | A yes to a suggestion opens it. It never counts as a yes to an order |
| "Dessert under ₹150" in Hyderabad ended in a dead end | Nothing there costs under ₹184, so Genie now says so. The judge also learned to check whether a request is possible |

**When a restaurant forgets an allergen label.** `npm run eval:labels` deletes each of the 3,133 allergen labels in turn and checks whether an allergic user is still protected. Trusting labels catches none. Reading the dish name catches 50%. Comparing with how other restaurants label the same dish catches 100%, with no correct dish wrongly blocked. Real menus are messier than this dataset, so expect less than 100% there.

## AI usage log

This project was built with **Claude Code (Claude Opus 5.6)**, used as a pair programmer in one long session.

- **Written by the AI, on my instructions:** application code, tests, evals, the interface and these documents.
- **Decided by me:** the track, the goal (go past the minimum, use ensembles where they help, keep every technique explainable), which bonus features to add, and which services to use.
- **Checked by running, not by trust:** automated tests, 40 evals with an independent judge, a smoke test over real HTTP, and use in a browser. The evals found real mistakes in AI-written code; they are listed above.
- **AI inside the product:** Genie can use Gemini, Groq or OpenRouter through one small client. No model decides whether a dish is safe or an order is confirmed.
