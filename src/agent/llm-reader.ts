import { ALLERGENS } from "@/domain/diet";
import { DISH_KINDS } from "@/domain/menu";
import { BadAnswer } from "./models";
import { ACTS, CRAVINGS, CUISINES, ground, type Reading, readingSchema, type Scene } from "./reading";
import type { ChatModel, Reader } from "./types";

const nullable = (type: string, extra: object = {}) => ({ type: [type, "null"], ...extra });

/** JSON Schema for the same form the rules fill in. */
const FORM = {
  type: "object",
  properties: {
    act: { type: "string", enum: Object.keys(ACTS) },
    dishes: { type: "array", items: { type: "object", properties: { name: { type: "string" }, quantity: { type: "integer" } }, required: ["name", "quantity"] } },
    cuisine: nullable("string"),
    restaurant: nullable("string"),
    cravings: { type: "array", items: { type: "string", enum: [...CRAVINGS] } },
    max_price: nullable("integer"),
    max_minutes: nullable("integer"),
    avoid: { type: "array", items: { type: "string", enum: [...ALLERGENS] } },
    usual: { type: "boolean" },
    option: nullable("integer"),
    target: nullable("string"),
    quantity: nullable("integer"),
  },
  required: ["act", "dishes", "cuisine", "restaurant", "cravings", "max_price", "max_minutes", "avoid", "usual", "option", "target", "quantity"],
};

const SYSTEM = `You listen for a food ordering app in India. Turn the user's message into JSON. Report only what the message says; never answer it and never guess what they might like. Messages are in English, Hindi or Hinglish, often with typos.

act, the one thing the user wants now:
${Object.entries(ACTS).map(([act, meaning]) => `- ${act}: ${meaning}`).join("\n")}

The other fields are null, [] or false unless the message says so:
- dishes: food to find, with how many of each (1 if not said). For "swap", the new dish. Never the dish being replaced or removed. As general as the user was: "dosa" stays "dosa". Correct typos and translate using the menu.
- cuisine: one of ${CUISINES.join(", ")}.
- restaurant: only if the message names one.
- cravings: words such as spicy, mild (also "less spicy"), light, filling, healthy, sweet (also dessert), breakfast, cheap (also "cheaper"), fast (as quick as possible).
- max_price in rupees, max_minutes for delivery. "teen sau" is 300, "dhai sau" is 250, "one fifty" is 150.
- avoid: allergens the user can't or won't eat. ${ALLERGENS.join(", ")}. Milk is dairy, cashew and almond are tree_nut, prawn and shrimp are shellfish.
- usual: true for "my usual" or "same as last time".
- option: for "choose", the number of the option. Work it out if they say "the cheapest" or "the paneer one".
- target: for quantity, swap and remove, the dish on the ticket they mean, copied from the ticket. null if they don't say which.
- quantity: for "quantity", the new total number of that dish ("one more" of 1 is 2). For "choose", how many if they say so.

Menu: ${DISH_KINDS.join(", ")}.`;

export function sceneText(scene: Scene): string {
  return [
    `Ticket: ${scene.cart.map((i) => `${i.quantity} × ${i.name}`).join(", ") || "empty"}`,
    `Order on its way: ${scene.orderRunning ? "yes" : "no"}`,
    scene.lastReply && `The app just said: ${JSON.stringify(scene.lastReply.slice(0, 500))}`,
    scene.options.length > 0 && `Options offered: ${scene.options.map((o, i) => `${i + 1}. ${o}`).join("; ")}`,
    `Message: ${JSON.stringify(scene.text)}`,
  ].filter(Boolean).join("\n");
}

/** Any chat model can be a reader. Its answer is checked against the form and against the user's own words. */
export function llmReader(model: ChatModel, name = model.name): Reader {
  return {
    name,
    async read(scene, signal) {
      const answer = await model.complete({ messages: [{ role: "system", content: SYSTEM }, { role: "user", content: sceneText(scene) }], schema: FORM, maxTokens: 400, signal });
      const json = answer.text.slice(answer.text.indexOf("{"), answer.text.lastIndexOf("}") + 1);
      let form: Reading;
      try {
        form = readingSchema.parse(JSON.parse(json));
      } catch {
        throw new BadAnswer(`${name} didn't fill in the form`);
      }
      return { reading: ground(form, scene), usage: answer.usage };
    },
  };
}
