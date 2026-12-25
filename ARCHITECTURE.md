# Architecture

```mermaid
flowchart LR
  subgraph clients [Clients]
    W[Genie web app]
    C[Claude, Cursor, any MCP client]
    F[Friend with a group link]
  end
  subgraph app [One Next.js app]
    R[REST API]
    M["/mcp<br/>Streamable HTTP"]
    G[Genie agent]
    S[Services: search, cart, orders, group]
    D[Domain rules: safety, ranking, ETA, lifecycle]
  end
  L[Gemini → Groq → OpenRouter → rules]
  P[(Postgres)]
  W --> R
  F --> R
  R --> G
  R --> S
  C -- bearer token --> M
  M --> S
  G -- MCP, in memory --> M
  G <--> L
  S --> D
  S --> P
```

Genie has no private door. It is an MCP client of the same server that Claude or Cursor connects to, so every guardrail protects every client, and a tool that works in Genie works everywhere.

| Folder | What it holds |
|---|---|
| `src/domain` | Pure rules with no database: safety, diet, query parsing, ranking, ETA, order lifecycle |
| `src/services` | Use cases on top of the database: search, cart, orders, auth, groups, suggestions |
| `src/mcp` | The tools, and the HTTP transport |
| `src/agent` | Genie: the loop, the ask-or-act gate, the truth check, model providers, the rule-based planner |
| `src/app`, `src/components` | REST routes and the interface |
| `evals`, `tests` | 40 end-to-end intents with an independent judge; unit and integration tests |

## Where each rule lives

| Rule | Enforced by |
|---|---|
| No dish that breaks an allergy or diet | `vetoesFor` in search, when adding, at preview and again inside the order transaction |
| No order without a confirmation | `orders.confirmation_id` is NOT NULL, UNIQUE and a foreign key: the database refuses |
| The yes was for exactly this order | The confirmation stores a fingerprint of dishes, quantities, prices, address, diet and allergies |
| One yes, one order | A single atomic UPDATE marks the confirmation as used |
| Second yes above ₹2,000 | The first yes only returns a stage-two confirmation |
| Restaurant text can't give orders | Vendor descriptions never leave the database. We write our own summary from typed fields |
| Users can't see each other | The user comes from the token. No tool takes a user id or an address |

### Why the confirmation id lives in code

If "ask before ordering" were a sentence in a prompt, one injected description or one confused model could skip it. Here `place_order` needs an id that only `preview_order` can create. It belongs to one user, matches one exact cart, lasts ten minutes and works once. Inside Genie there is one more check that only a chat can make: the id must come from the reply the user is answering, and that answer must be a plain yes, read by code and not by the model.

## The ensembles

**Safety: any checker can veto.** Four independent checkers judge every dish. *Label* trusts the allergen fields. *Name* infers ingredients from the dish name. *Peers* looks at how other restaurants label the same dish. *Logic* spots labels that contradict each other. We don't average them, because a wrong "safe" can hurt someone and a wrong "blocked" only hides a dish.

**Search: gate, then fuse.** Every word must match, by spelling, a small typo, or meaning ("light", "breakfast"), so "chicken biryani" never returns paneer biryani. Then separate rankers (relevance, rating, speed, price, past orders, time of day) each order the matches, and Reciprocal Rank Fusion combines their positions. Positions are comparable even when a price and a rating aren't.

**Models: a chain.** Gemini, Groq and OpenRouter share one API shape. If one fails, the next takes over in the same turn. The last link is a rule-based planner that needs no network, and it also serves as the baseline in our evals.

## One Genie turn

1. **Ask or act.** Code checks whether the message has anything to act on. For "something nice" or "make it two" with an empty cart, the cart and order tools are removed for that turn, so the model can only ask.
2. **Loop.** The model calls tools through MCP. Each call streams to the screen. At most ten steps.
3. **Truth check.** Before a reply is saved, code looks for claims the tools don't support: an order that wasn't placed, or a rupee amount nobody returned. One retry, then the reply is written directly from the tool results.

## Data model

```mermaid
erDiagram
  users ||--o{ auth_tokens : has
  users ||--o| carts : has
  carts ||--o{ cart_items : holds
  restaurants ||--o{ dishes : sells
  dishes ||--o{ cart_items : "is in"
  users ||--o{ confirmations : sees
  confirmations ||--o| orders : allows
  users ||--o{ orders : places
  users ||--o| chats : has
  users ||--o| group_orders : hosts
  group_orders ||--o{ group_guests : joined_by
```

Only hashes of tokens and passwords are stored. Each order keeps the prices, address and safety checks as they were when it was placed.

## Trade-offs

- **The order simulator is a function, not a job.** The planned times are saved with the order, and the status is worked out from the clock. Nothing to schedule, nothing to lose in a restart, and tests can jump through time. A real kitchen would need events instead.
- **Live tracking uses server-sent events that check the database.** Simple and works on serverless, at the cost of one small query every couple of seconds per open order.
- **The MCP server is stateless.** Any server instance can answer any request. It can't push messages to clients, so tracking in Claude means asking again.
- **Search reads one city's dishes into memory.** That's a few hundred rows and it keeps ranking readable. With a million dishes, the gate would move into a Postgres index.
- **The yes reader is strict.** "Yes, but make it two" is treated as a change, and an unusual way of saying yes may be asked again. That is the right way to be wrong.
- **An explicit price limit is hard, the profile budget is soft.** If you say "under 300", nothing above ₹300 is offered. Going over your usual budget only gives a warning, because you may mean it.
- **Genie's memory is the last 40 messages plus past orders.** No embeddings: with 46 dish names, counting works better and can be explained.
