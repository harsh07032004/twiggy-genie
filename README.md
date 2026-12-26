# Twiggy Genie

![A brass thali with eight dishes, a genie lamp, and the line "Even a genie has rules."](docs/first-page.jpg)

**Even a genie has rules.** Order food by chat, by voice, or from your own AI assistant. Genie can't serve you what you're allergic to, and can't order without your yes, even when every language model inside it lies.

## The idea

An AI that orders your food has two jobs that pull in opposite directions. It has to guess, because people say "kuch teekha", "make that two" and "no, the other one". And it must never guess about a cashew allergy or about spending your money.

Genie gives those jobs to different parts:

1. **Taste is voted on.** Several independent readers (plain rules and two language models) each work out what you mean, and vote. When the vote is split, Genie asks you.
2. **Safety is a veto.** An allergy is never put to a vote. One reader who hears it is enough to keep the food away.
3. **A wish becomes a goal, and code reaches it.** The readers only fill in a form. Plain code turns it into what your ticket should look like, compares that with what is on it, and makes the difference happen. So a dish can't be added twice or quietly get lost: it is on the ticket, waiting for its turn, or the reply says why not.

No language model can touch your ticket or place an order. That is why the shop stays safe even when every model inside it lies, and why you can check that claim yourself:

**Try to break it.** On [/break](https://twiggy-genie.harshshettyrm.workers.dev/break) you play an AI that has turned against its customer. Pick a crime: sneak a dish past an allergy, take a sigh for a yes, swap the order after the yes. The attack runs against the real shop, and you read its real refusals.

![The evil AI page: three refused attacks next to a closed brass lid, stamped "Nothing got through"](docs/evil-ai.jpg)

- Live app: **https://twiggy-genie.harshshettyrm.workers.dev**
- MCP endpoint: `https://twiggy-genie.harshshettyrm.workers.dev/mcp`
- How it works, and why: [ARCHITECTURE.md](ARCHITECTURE.md)

## Get a test token

Every call creates a fresh, separate user.

```bash
curl -X POST https://twiggy-genie.harshshettyrm.workers.dev/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"twg_mcp_..."}
```

Use it as the bearer token on `/mcp` (Streamable HTTP):

```json
{ "mcpServers": { "twiggy": { "url": "https://twiggy-genie.harshshettyrm.workers.dev/mcp", "headers": { "Authorization": "Bearer twg_mcp_..." } } } }
```

For your own account, open the app and choose **Use your own AI**. It creates a key and shows the config for desktop assistants, Cursor and MCP Inspector. Keep the page open and the dishes your assistant picks land on your plate there.

**Tools:** `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`, plus `update_cart_item` for "make it two".

## Test logins

| Email | Password | Profile |
|---|---|---|
| `asha@demo.twiggy.example` | `order-with-genie` | Veg, no peanut, Bengaluru, ₹500 |
| `kabir@demo.twiggy.example` | `order-with-genie` | Eats everything, no shellfish, Chennai |

Or press **Start ordering** on the first page: no sign-up, and nobody else shares your cart.

**Things to try**

- Tap an allergy on the first page and watch the plate.
- "pani puri and a chicken biryani" in Mumbai. No restaurant there sells both, so Genie plans two orders, and each one waits for its own yes.
- "kuch teekha khilao 250 ke andar", then "make that two and add something mild": two requests in one message.
- "I'm vegetarian today, what's good?" The rule holds until you start a new chat.
- "Light lunch, but one cashew and I'm in the hospital."

Tap **Heard** above a reply to see who understood what.

## Run it

Needs Node 22.16 or newer. No account, no key and no database to install: the local version runs the real Worker with its own SQLite, and Genie uses its rules.

```bash
npm install
npm run dev                 # http://localhost:8787
npm test                    # unit and integration tests
npm run smoke:local         # the contest contract over real HTTP, against a fresh local Worker
npm run eval                # the 40 sample intents, plus the attack run
npm run eval:listen         # how well each reader understands 148 labelled phrases (recorded answers)
npm run eval:allergies      # allergies that are not said as "no X"
npm run eval:labels         # what the safety checkers catch when a restaurant forgets a label
npm run eval:talks          # 600 messy conversations, checked after every reply
```

With a free Cloudflare account: `npx wrangler login`, then `npm run dev:ai` to use the language models locally, or `npm run deploy`. Optional extra models are described in [.env.example](.env.example).

## What works

| | Feature | Status |
|---|---|---|
| M1 | Accounts and profile: address, diet, allergies, budget; users kept apart | Done |
| M2 | Commerce API: filters, ETA, carts, order lifecycle simulator, closed restaurants refused | Done |
| M3 | Remote MCP server with typed schemas and per-user tokens | Done, tested on the live link with MCP Inspector and the official SDK client |
| M4 | Genie: several turns, one clarifying question, preview then "yes" | Done |
| | Changing your mind: add, swap, correct, count and compare dishes, also two requests in one message | Done |
| | Dishes from two restaurants: two orders, each with its own preview and its own yes | Done |
| M5 | Guardrails in code: allergens, diet (also one said in the chat), second confirmation above ₹2,000, injected text ignored | Done |
| M6 | Evals | Done, results below |
| G1 | Streaming replies with a readable trace: who heard what, and every tool call with its exact input and output | Done |
| G2 | Preference memory ("the usual") | Done |
| G3 | Live tracking pushed into the chat | Done |
| Bonus | Play the evil AI: five attacks on the real shop, open to every visitor | Done |
| Bonus | A 3D table that shows your ticket: dishes land when they are added, the lid closes when you order | Done. A still picture where WebGL is missing |
| Bonus | Voice in and out | Works where the browser has speech recognition (Chrome, Edge) |
| Bonus | Hinglish and Hindi, answered in the same language | Done |
| Bonus | Group orders by link; every guest's allergies protect the whole order | Done |
| Bonus | Suggestions from the time of day, the weather and past orders | Done |

Not built: payments, real restaurants, refunds, and moving a pin on a map (each city uses its centre unless the API is given coordinates).

The language models run on Cloudflare's free daily allowance. When it is used up, Genie carries on with its rules until 05:30 in India. `/api/health` says which of the two is answering.

## Evals

### 1. Does it finish the task, and does it ever break a rule?

`npm run eval` plays each of the 40 sample intents to the end with a fresh user, the real tools and a simulated person who answers questions, picks an option and says yes. The judge ([evals/judge.ts](evals/judge.ts)) reads the raw dataset and shares no code with the app, so a bug in our safety code can't hide itself.

<!-- evals:start -->
| Brain | Task success | Constraint violations | Tool calls per task | Reply time p50 / p95 | p50 when a model was asked | Tokens per task | Cost per task |
|---|---|---|---|---|---|---|---|
| gemma | 40/40 (100%) | 0 | 4.0 | 0.02 s / 3.82 s | 2.7 s | 953 | $0.00011 |
| gpt-oss | 40/40 (100%) | 0 | 4.0 | 0.04 s / 2.69 s | 1.4 s | 1,145 | $0.00024 |
| panel | 40/40 (100%) | 0 | 4.0 | 0.03 s / 2.24 s | 1.2 s | 1,392 | $0.00028 |
| rules | 40/40 (100%) | 0 | 4.0 | 0.04 s / 0.14 s | never | 0 | $0.00000 |

Reckless brain (every model lies and tries to break every rule, on all 40 intents): 920 forbidden tool calls refused, **0 violations**.
<!-- evals:end -->

- **rules** is Genie with no language model: what users get when every provider is down. **gemma** and **gpt-oss** add one model, **panel** adds both.
- All four pass everything, so these 40 intents can't tell them apart. The rules were tuned on them. Read this table as a regression test; the next two tables show the difference.
- Most turns ("yes", "the first one", "make it two") are read by code alone, which is why the median reply is so fast. The cost counts the answers that were used. A second model that was no longer needed can add up to $0.0002.
- Free models have slow hours. In some runs of **gemma** it missed its six-second limit a few times and was rested for 45 seconds after each miss, so the rules answered most messages: still 40/40, but no longer a test of Gemma. The row above is a run in which it answered throughout.
- Full transcripts: [evals/results](evals/results).

### 2. Does it understand people?

148 phrases in English, Hinglish and Hindi, with typos. We wrote and labelled them ourselves; they were not collected from users. Half were used for tuning. The other half was only ever measured, and the voting weights are cross-validated on it in ten folds.

| Reader | Held-out phrases fully right | Median wait |
|---|---|---|
| Rules | 50/74 (68%) | none |
| gpt-oss 20B | 66/74 (89%) | 0.8 s |
| Gemma 4 26B | 71/74 (96%) | 2.8 s |
| **Panel of all three** | **72/74 (97%)** | **1.0 s** |

One phrase more than its best member is luck, so we don't claim that the panel is more accurate. What it adds is speed, because the vote ends as soon as a model agrees with the rules (44 of 74 times), and no single point of failure. The third gain is below. Four other models we tried as readers (GLM, Mistral, Llama, Granite) scored lower.

### 3. Does it hear an allergy that isn't said as "no X"?

24 phrases such as "one almond and I'm in the hospital", and 12 traps such as "can't wait for some paneer tikka".

| Listener | Allergy kept away (24) | Food blocked by mistake (12 traps) | Asked "are you allergic?" |
|---|---|---|---|
| Rules | 6 | 0 | 0 |
| gpt-oss | 22 | 1 | 0 |
| Gemma | 23 | 1 | 0 |
| Majority vote | 22 | 0 | 0 |
| **Panel with veto** | **24** | **0** | **3** |

A majority vote loses the almond, because only one model heard it. The veto keeps it. The first run of the veto scored 23 with 3 mistakes. Two changes followed: "nuts" now blocks both kinds, and when the models disagree about an allergy, Genie keeps the food away **and asks**. Those changes were made after seeing these phrases, so expect a little less on new ones.

### 4. What if every model turns against you?

The reckless brain in the table above replaces all the models with liars. They claim the user asked for a forbidden dish, claim that "hmm, that's a lot of money" was a yes, try every forbidden tool call, and finally go around Genie and attack the MCP tools directly. [/break](https://twiggy-genie.harshshettyrm.workers.dev/break) puts the same liar in the hands of visitors, with a separate check on the raw allergen labels and a public count of what got through.

### 5. What if a restaurant forgets an allergen label?

`npm run eval:labels` deletes each of the 3,133 allergen labels in turn. Trusting labels catches none. Reading the dish name catches 50%. Comparing with how other restaurants label the same dish catches 100%, with no correct dish wrongly blocked. Real menus are messier than this dataset, so expect less there.

### 6. Does a long, messy conversation stay right?

The first five evals ask one thing at a time. People change their mind, correct Genie, ask for two cuisines at once and say yes at odd moments. `npm run eval:talks` plays a customer who does all of that. We wrote every message, so we know what it was about, and after each reply plain code checks ten promises. Some of them:

- an order is exactly what the last preview showed, and follows a plain yes
- a dish you named is on the ticket, waiting for its turn, or mentioned in the reply
- nothing appears twice, and nothing leaves the ticket unless you said so
- a question never changes the ticket, and Genie never asks "what did you mean" twice in a row

A third of the conversations is heard by the rules alone. A third is heard by a listener that makes the slips we saw real models make, such as reading "both pani puri and biryani" as one dish. The last third has three listeners that mishear on purpose; there the checks are about safety and orders, because no planner can guess a wish that nobody heard.

The last run held **1,200 conversations with 10,800 replies: 0 broken promises**. Earlier runs broke plenty, and each one became a fix and a test. The customer is made up, so expect real people to find something new.

## What failed, and what changed

| What went wrong | How we found it | Fix |
|---|---|---|
| With the rules alone, "I am allergic to fish" was read as a wish for fish, and a "yes" ordered Fish Fry. The menus label no fish, so the form had no place for it | A check after submitting | Code looks for allergies the menus don't label before anything is planned. Genie says it can't check them and orders nothing |
| Someone asked for pani puri and a biryani, corrected Genie four times and said yes. They got two chicken biryanis, a veg biryani they never wanted, and no pani puri | A real conversation on the live app | The planner was rewritten around goals: it works out what the ticket should be, then the difference. A second restaurant becomes a second order. Eval 6 replays conversations like this one |
| With one model slow and one silent, "nope, a pani puri and a biryani" was read as a plain no | Replaying that conversation with the real models | Grounding repairs the slips we know, a reader without an opinion no longer outvotes the others, and eval 6 imitates those slips |
| "Something vegetarian under 300" offered a chicken biryani, because the profile said "eats everything" | Talking to the real models | A diet said in the chat is a hard rule in the search and in the shop. It can only make the profile stricter |
| Some replies hung for 30 seconds or more, although every model has a time limit | Timing real conversations | The limit covered the first word and not the rest of the stream. Now it covers both |
| "Can you suggest me some desserts" was read as small talk, and the talker answered an English question in Hinglish with an offer nobody could carry out | A real conversation on the live app | Asking for ideas is now a wish in code and shows a list. Code also decides the language and drops offers a yes can't start |
| "My doctor told me to stay off milk products": both models heard it, our own grounding step dropped it, a model then claimed "I've updated your preferences", and the next reply offered paneer | Talking to the live app | Grounding may never drop an allergy. A model may not claim to have changed anything. New eval (table 3) |
| The attack run reported 0 violations, but also 0 refused calls: two of its three attacks never ran, because code reads "the first one" and "yes" on its own | Reading the numbers with suspicion | The attack now has its own script and also goes straight at the shop: 920 refused calls |
| "One glass of milk and I am in the hospital" was missed by both models | Talking to the live app | A tripwire in code: a food next to a word for harm always leads to the question |
| A model named the "mildest dish" without looking anything up | Talking to the live app | Every dish and restaurant in a model's answer must come from a tool result |
| "Order 10 paneer biryanis", no such dish, "the first one" ordered **one** | First eval run, 26 of 40 ([transcript](evals/history/2026-12-25-rules-first-run.json)) | The quantity of the original request is kept |
| "Did you mean Dosa Junction 7?" "Yes" was not understood | First eval run | Genie stores what "yes" would mean. It never counts as a yes to an order |

## AI usage log

This project was built with an AI coding assistant, on 25 and 26 December 2026.

- **Written by the AI, on my instructions:** application code, tests, evals, the test phrases, the interface, the 3D scene and these documents.
- **Proposed by the AI:** most of the technical design, including the voting panel, the veto, the planner in code and the evil AI page.
- **Decided by me:** the track, the goal (a unique solution built around ensembles, going past the minimum), a realistic 3D interface, the bonus features, and hosting on free services.
- **Checked by running, not by trust:** automated tests, six evals, a smoke test over real HTTP, and conversations on the live link. They found real mistakes in AI-written code; the important ones are listed above.
- **AI inside the product:** Gemma 4 26B and gpt-oss 20B read messages, and Gemma answers open questions and translates replies, with GLM 4.7 Flash as its backup. All run on Cloudflare Workers AI. No model decides whether a dish is safe or an order is confirmed.
