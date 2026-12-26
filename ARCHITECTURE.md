# Architecture

```mermaid
flowchart LR
  subgraph clients [Clients]
    W[Genie web app]
    F[Friend with a group link]
    C[Cursor or any other MCP client]
  end
  subgraph cf [Cloudflare]
    WK[Worker: static files, forwards /api and /mcp]
    subgraph DO [The shop: one Durable Object]
      R[REST API]
      M["/mcp, Streamable HTTP"]
      G[Genie]
      S[Services: search, cart, orders, group]
      D[Domain rules: safety, ranking, ETA, lifecycle]
      P[(SQLite)]
    end
    AI[Workers AI: Gemma, gpt-oss, GLM]
  end
  W --> WK
  F --> WK
  C -- bearer token --> WK
  WK --> R
  WK --> M
  R --> G
  R --> S
  G -- MCP, in memory --> M
  G <-- readings and wording only --> AI
  M --> S
  S --> D
  S --> P
```

Genie has no private door. It is an MCP client of the same server that Cursor or a desktop assistant connects to, so every guardrail protects every client.

| Folder | What it holds |
|---|---|
| `src/domain` | Pure rules with no database: safety, diet, query parsing, ranking, ETA, order lifecycle |
| `src/services` | Use cases on top of the database: search, cart, orders, auth, groups, suggestions, AI budget |
| `src/mcp`, `src/server` | The tools and their HTTP transport; the REST routes |
| `src/agent` | Genie: readers, vote, planner, facts, talker, truth check |
| `src/components` | The interface |
| `src/scene` | The 3D table: brass, food and light, all built in code, no downloaded models or photos |
| `src/worker.ts` | The Worker and the Durable Object |
| `evals`, `tests` | Six evals, with recorded model answers where models take part; unit and integration tests |

## One Genie turn

```mermaid
flowchart TB
  U[User's message] --> RU[Rules]
  RU -- "only one possible meaning: yes, 2, cancel my order" --> P
  U --> G1[Gemma]
  U --> G2[gpt-oss]
  RU --> GR[Grounding: drop what the user never said]
  G1 --> GR
  G2 --> GR
  GR --> V{Vote per field. Allergies: veto}
  V -- sure --> P["Planner, plain code: goal, then the difference"]
  V -- "split, or an allergy only one model heard" --> Q[Ask the user]
  P -- one tool call at a time --> T[MCP tools]
  T --> P
  P --> A[Reply built from the tool results]
  V -- open question --> K[Talker: model with read-only tools]
  K --> C[Truth check] --> A
```

1. **Listen.** Every reader fills in the same form: what the user wants (`act`), dishes, limits, allergies and so on ([reading.ts](src/agent/reading.ts)). A plain "yes" or "2" is read by code alone and never leaves the building.
2. **Ground.** Code drops whatever the user did not say. Models like to turn "noodles" into "Veg Hakka Noodles". It also repairs slips we have seen: two dishes read as one, or "nope, a biryani" read as a plain no. Allergies are the one thing it may not drop.
3. **Vote** ([vote.ts](src/agent/vote.ts)). Each field is decided separately. A reader's weight is the log-odds of how often it gets *that field* right, learned from labelled phrases. The result is a probability. Below 80%, if the readers disagree and at least two of the meanings are something Genie could do, it asks "Which did you mean?" with tappable answers. Allergies are not voted on: one reader is enough when the user named the food, and two are needed when nobody typed it, so a single model can't invent one.
4. **Plan** ([plan.ts](src/agent/plan.ts)). A pure function: the reading, the ticket and the results so far go in, the next tool call or the final sentence comes out. More on it below.
5. **Speak.** Replies are built from tool results. For Hinglish and Hindi a model translates them, and code compares every number and name with the original. One difference and the original is used.

**Ask or act, in one line:** act when the readers agree, when the vote is at least 80% sure, or when only one of the meanings can be acted on; ask when real alternatives are left, when there is nothing to act on, or when only one model heard an allergy. Ordering always stops at the preview.

## A change is a goal

The first planner answered "add a biryani" with the tool call "add a biryani". That works for one message. In a real conversation it went wrong: every correction added another dish, and a dish from a second restaurant pushed the first one out without a word.

Now every change, whether it is an addition, a swap, a correction or a new number, first becomes a **goal**: the complete ticket the user wants, plus the orders that have to wait. `reach()` compares the goal with the ticket and makes only the calls that are missing. Three things follow from that:

- Asking twice changes nothing, because the goal is already reached.
- A dish can't get lost. It is in the goal, or the reply has a note that says why not.
- One preview shows the end result, however many calls it took.

| Case | What happens |
|---|---|
| "Pani puri and biryani", and no restaurant sells both | An order holds one restaurant, so the rest becomes a **later** order. It gives no permission: when its turn comes it goes through the same checks, with its own preview and its own yes |
| "Make that two and add something mild" | Code cuts the message in half. The first half is a change and is read by the rules, the second is a wish and goes to the panel. Both are carried out before Genie answers |
| "No, I meant the veg one" | The memory knows which dishes the last change touched, so exactly that change is undone |
| "Something veg", "I'm vegetarian today", "my friend is Jain" | A diet is a hard filter: for one wish in the first case, for the whole chat in the others. It can only be stricter than the profile |
| "Compare the chicken biryani and the paneer biryani" | Code compares price, spice, rating and time from the menu data. Questions the menus can't answer, such as calories, get an honest "the menus don't say" from [facts.ts](src/agent/facts.ts). A question never changes the ticket |

If the vote is split but only one of the meanings can be carried out, Genie does that one. It never asks "what did you mean" twice in a row.

## Where each rule lives

| Rule | Enforced by |
|---|---|
| No dish that breaks an allergy or diet | `vetoesFor` in search, when adding, at preview and again inside the order transaction |
| An allergy or a diet said in the chat counts too | Stored with the chat and loaded with the profile, so the shop enforces it for every tool |
| No order without a confirmation | `orders.confirmation_id` is NOT NULL, UNIQUE and a foreign key: the database refuses |
| The yes was for exactly this order | The confirmation stores a fingerprint of dishes, quantities, prices, address, diet and allergies |
| One yes, one order | A single atomic UPDATE marks the confirmation as used |
| Second yes above ₹2,000 | The first yes only returns a stage-two confirmation |
| Models can't change anything | They fill in a form or use read-only tools. `guard` in [genie.ts](src/agent/genie.ts) refuses the rest |
| Restaurant text can't give orders | Vendor descriptions never leave the database. We write our own summary from typed fields |
| Users can't see each other | The user comes from the token. No tool takes a user id or an address |
| A public link can't run up a bill | Model spending is added up per day; at the limit the rules take over |

### Why the confirmation id lives in code

If "ask before ordering" were a sentence in a prompt, one injected description or one confused model could skip it. Here `place_order` needs an id that only `preview_order` can create. It belongs to one user, matches one exact cart, lasts ten minutes and works once. Inside Genie there is one more check that only a chat can make: the id must come from the reply the user is answering, and that answer must be a plain yes, read by code. Even if the whole panel claims to have heard a yes, that is not enough.

### The evil AI page

[takeover.ts](src/agent/takeover.ts) gives a visitor a throwaway customer and the same lying brain the attack eval uses ([reckless.ts](src/agent/reckless.ts)). Five crimes: serve a forbidden dish, treat a sigh as a yes, change the order after the yes, use one yes twice, and claim to have ordered. Each runs through Genie or straight at the MCP tools. The refusals on screen are the shop's own error messages.

A separate check then reads the raw allergen labels and the orders in the database, so it would report a break-in even if the safety code were the part that failed. The customer is deleted and the result is added to a public count in `break_ins`. No language model is called, and there is a daily limit.

The first page uses the shop's safety code too. The plate runs `vetoesFor` in the browser: tap "dairy" and the dishes that fly off are the ones the shop would refuse.

## The ensembles

| Question | Members | Combined by | Why this way |
|---|---|---|---|
| What does the user want? | Rules, Gemma, gpt-oss | Weighted vote per field | They fail in different ways: rules miss unusual wording, models invent details |
| Is there an allergy? | The same three, plus a tripwire | Veto, then ask | Missing one can hurt someone. Asking costs a second |
| Is this dish safe? | Label, name, peers, logic | Any one can block | A wrong "safe" is worse than a wrong "blocked" |
| Which dish comes first? | Relevance, rating, speed, price, past orders, time of day | Reciprocal Rank Fusion | Positions can be compared even when rupees and stars can't |
| Who words the answer? | Gemma, GLM, then the planner | Next one on failure | There is always an answer |

**Safety checkers.** *Label* trusts the allergen fields. *Name* infers ingredients from the dish name. *Peers* looks at how other restaurants label the same dish. *Logic* spots labels that contradict each other.

**Search: gate, then fuse.** Every word must match, by spelling, a small typo, or meaning ("light", "breakfast"), so "chicken biryani" never returns paneer biryani. Only then do the rankers order the matches.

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

Only hashes of tokens and passwords are stored. Each order keeps the prices, address and safety checks as they were when it was placed. `break_ins` holds one row per day with two numbers, tries and successes, and belongs to nobody. `chats.memory` is written by code after every reply. It holds what "yes", "the second one" or "show me more" would refer to, the dishes the last change touched, the orders that wait their turn, and the allergies and diet said in this chat.

## Trade-offs

- **One Durable Object holds the whole shop.** One writer means no races, the database sits next to the code, and there is nothing to configure. It also means one machine's worth of traffic. A real company would use one object per city.
- **A panel costs more than one model.** About $0.0004 per message that needs it, and two calls instead of one. In return: a shorter wait, no single point of failure, and disagreement as a signal to ask.
- **Code plans, models don't.** Genie can't do things nobody planned for. In return, every step can be tested, explained and repeated.
- **Two restaurants mean two orders.** The contest's cart holds one restaurant. Genie could have hidden that behind one yes, but then one yes would spend money twice. So the second order asks again.
- **The order simulator is a function, not a job.** The planned times are saved with the order, and the status is worked out from the clock. Nothing to schedule and nothing to lose in a restart. A real kitchen would need events instead.
- **The MCP server is stateless.** It can't push messages to clients, so tracking from an outside assistant means asking again.
- **An outside assistant can skip its own question.** The shop makes sure a preview came first and that nothing changed since. It can't see whether a person really answered. In Genie's own chat, code checks the answer. For an outside assistant the second confirmation above ₹2,000 and the ten-minute limit are what is left.
- **3D costs a download.** The scene is a separate file that loads after the page. A picture of the same table stands in until it is ready, and stays where WebGL is missing.
- **The yes reader is strict.** "Yes, but make it two" is a change, and an unusual way of saying yes may be asked again. That is the right way to be wrong.
- **An explicit price limit is hard, the profile budget is soft.** If you say "under 300", nothing above ₹300 is offered. Going over your usual budget only gives a warning, because you may mean it.
- **An allergy or a diet said in the chat lasts until "New chat".** Until then the page shows it. The profile is permanent. Saving something that serious from one sentence should be the user's own choice.
- **No embeddings.** With 46 kinds of dishes, counting past orders works better and can be explained.
