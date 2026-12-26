import { isMenuWord } from "@/domain/menu";
import { parseQuery } from "@/domain/query";
import { chosenOption, isNo, isYes, newQuantity, orderQuantity, wantsCancel } from "./intent";
import { closest, CRAVINGS, CUISINES, dishWords, EMPTY, ground, type Reading, saysSomething, type Scene } from "./reading";

/**
 * THE RULES READER
 *
 * Fills in the same form as the language models, using only patterns. It takes no time and costs nothing, it is
 * always available, and it never invents anything. On its own it is the baseline the panel has to beat.
 */
const USUAL = /\b(?:usual|same as (?:last time|before)|hamesha wal[aie]|last time)\b/i;
const FOOD_WORDS = /\b(?:hungry|bhook|food|khana|eat|dinner|lunch|order|something|kuch|surprise|suggest)\b/i;
const QUESTION = /^(?:is|are|does|do|what|which|who|how|why|can you|kya)\b|\?\s*$/i;
const GREETING = /^\s*(?:hi|hello|hey|namaste|thanks?|thank you|great|good (?:morning|evening)|bye)\b[\s!.,]*(?:genie|there|thanks?|thank you|so much|bhai)?[\s!.]*$/i;
const TRACK = /\b(?:where|track|status|kahan|kaha|kab tak)\b|\bhow (?:much )?long(?:er)?\b|\bon (?:the|its) way\b/i;
const SHOW_CART = /\b(?:what'?s|what is|show|see|view)\b.*\b(?:cart|ticket|basket)\b|\b(?:how much|kitna)\b.*\b(?:total|hua|it)\b/i;
const CHECKOUT = /\b(?:preview|review|check ?out|that'?s all|bas itna|final (?:bill|order))\b/i;
const SWAP = /\b(?:swap|replace|change)\b\s+(?:the\s+)?(.+?)\s+(?:for|with|to)\s+(.+)|(\w+) ki jagah (.+)/i;
const INSTEAD = /(.+)\binstead of\b\s+(?:the\s+)?(.+)/i;
const REMOVE = /\b(?:remove|delete|take off|get rid of|without the)\b\s+(?:the\s+)?(.+)|\btake (?:the\s+)?(.+?) off\b|^(?:the\s+)?(.+?)\s+(?:hata|nikal) ?do\b/i;
const MORE = /\b(?:one more|another|ek aur)\s+(.+)|\bdouble (?:the\s+)?(.+)/i;
const EACH_NEW = /\b(?:make (?:the )?(.+?) (?:into )?)(\d{1,2}|two|three|four|five|six)(?: plates?)?\s*$/i;

/** True when no language model could add anything: a plain yes, "2", "make it two", "cancel my order". */
export type RulesReading = { reading: Reading; certain: boolean };

export function rulesReading(scene: Scene): RulesReading {
  const found = readActs(scene);
  return { reading: ground(found.reading, scene), certain: found.certain };
}

function readActs(scene: Scene): RulesReading {
  const { text, cart } = scene;
  const as = (part: Partial<Reading>, certain = false): RulesReading => ({ reading: { ...EMPTY, ...part }, certain });
  const food = readFood(text);
  const last = cart.at(-1)?.name ?? null;
  const onTicket = (words: string) => closest(words, cart.map((i) => i.name));

  if (isYes(text)) return as({ act: "confirm" }, scene.awaitingYes || cart.length > 0);
  if (/^\s*(?:no|nope|nahi|not now|no thanks?|no thank you)\s*[.!]*$/i.test(text)) return as({ act: "decline" }, true);
  if (scene.options.length) {
    const option = chosenOption(text);
    if (option && option <= scene.options.length) return as({ act: "choose", option, quantity: orderQuantity(text) > 1 && /\b(?:of|plates?)\b/i.test(text) ? orderQuantity(text) : null }, /^\W*(?:the )?\w+(?: one)?(?:,? please)?\W*$/i.test(text));
  }
  // "The second one" can only mean a list, and there is none.
  if (!scene.options.length && /^\W*(?:the )?(?:first|second|third|fourth|pehl[aie]|doosr[aie]|dusr[aie]|teesr[aie])(?: (?:one|wal[aie]))?(?:,? please)?\W*$/i.test(text)) return as({ act: "choose" }, true);
  if (scene.orderRunning && wantsCancel(text)) return as({ act: "cancel" }, /^\s*(?:please )?cancel (?:it|(?:my|the) order)\W*$/i.test(text));
  if (scene.orderRunning && TRACK.test(text)) return as({ act: "track" }, /^\s*where is my order\W*$/i.test(text));
  if (SHOW_CART.test(text)) return as({ act: "show_cart" });
  if (CHECKOUT.test(text)) return as({ act: "checkout" }, /^\s*show me the order preview\W*$/i.test(text));

  if (cart.length) {
    const swap = SWAP.exec(text);
    const instead = INSTEAD.exec(text);
    const [old, fresh] = swap ? [swap[1] ?? swap[3], swap[2] ?? swap[4]] : instead ? [instead[2], instead[1]] : [];
    if (old && fresh) return as({ ...readFood(fresh), act: "swap", target: onTicket(old) ?? last });
    if (/\bcheaper\b/i.test(text) && onTicket(text)) return as({ act: "swap", target: onTicket(text), cravings: ["cheap"] });
    const quantity = newQuantity(text);
    if (quantity !== null) return as({ act: "quantity", quantity, target: null }, cart.length === 1);
    const remove = REMOVE.exec(text);
    if (remove) return as({ act: "remove", target: onTicket(remove[1] ?? remove[2] ?? remove[3] ?? "") });
    const more = MORE.exec(text);
    const moreOf = more && cart.find((i) => i.name === onTicket(more[1] ?? more[2]!));
    if (moreOf) return as({ act: "quantity", target: moreOf.name, quantity: more[2] ? moreOf.quantity * 2 : moreOf.quantity + 1 });
    const each = EACH_NEW.exec(text);
    if (each && onTicket(each[1]!)) return as({ act: "quantity", target: onTicket(each[1]!), quantity: orderQuantity(`${each[2]} plates`) });
  }
  if (scene.options.length && !isNo(text)) {
    const match = closest(text, scene.options);
    const unique = match && scene.options.filter((o) => closest(text, [o]) && dishWords(o).filter((w) => dishWords(text).includes(w)).length === dishWords(match).filter((w) => dishWords(text).includes(w)).length).length === 1;
    if (unique && !QUESTION.test(text)) return as({ act: "choose", option: scene.options.indexOf(match) + 1 });
  }
  if (isNo(text) && !saysSomething(food)) return as({ act: "decline" });
  if (GREETING.test(text)) return as({ act: "chat" });
  if (QUESTION.test(text) && !/^can (?:i|you) (?:get|have|bring|add|send)|^(?:do you have|kya)\b/i.test(text)) return as({ act: "chat" });
  if (saysSomething(food) && !(cart.length && food.avoid.length && !food.dishes.length)) return as({ ...food, act: "find" });
  if (cart.length && food.avoid.length) return as({ act: "chat", avoid: food.avoid });
  return as({ act: FOOD_WORDS.test(text) || parseQuery(text).terms.length ? "find" : "chat" });
}

/** The food a piece of text asks for: "ek butter chicken aur do jeera rice, 300 ke andar". */
function readFood(text: string): Reading {
  const q = parseQuery(text);
  const named = /\bfrom\s+(?:the\s+)?([a-z][\w' ]+?\d+)\b/i.exec(text)?.[1] ?? null;
  const cuisine = CUISINES.find((c) => text.toLowerCase().includes(c.toLowerCase())) ?? null;
  const known = q.terms.filter((t) => isMenuWord(t) || t === "curry");
  const cravings = CRAVINGS.filter((c) => q.terms.includes(c) || (c === "sweet" && q.terms.includes("dessert")) || (c === "fast" && q.terms.some((t) => t === "quick" || t === "fastest")) || (c === "cheap" && q.terms.some((t) => /^cheap/.test(t))));
  const mild = /\b(?:less|not (?:too|so|very)) spicy\b|\bkam (?:teekha|mirchi)\b/i.test(text);

  const pieces = named ? [] : text.split(/,|&|\+|\band\b|\baur\b|\bwith\b/i);
  const many = pieces.length > 1 && pieces.every((p) => dishWords(p).length > 0) && dishWords(text).some(isMenuWord);
  // "Chinese" and "south indian breakfast" are cuisines, not dishes.
  const inCuisine = new Set(cuisine === "Biryani" ? [] : (cuisine?.toLowerCase().split(" ") ?? []));
  const wordsOf = (piece: string) => dishWords(piece).filter((w) => !inCuisine.has(w));
  const dishes = many
    ? pieces.map((p) => ({ name: wordsOf(p).join(" "), quantity: orderQuantity(p) })).filter((d) => d.name)
    : known.length || (!cravings.length && !cuisine && wordsOf(text).length === 1)
      ? [{ name: wordsOf(text).join(" "), quantity: orderQuantity(text) }].filter((d) => d.name && !named)
      : [];
  return {
    ...EMPTY, act: "find", dishes, cuisine: cuisine === "Biryani" ? null : cuisine, restaurant: named, cravings: mild ? ["mild"] : cravings,
    max_price: q.maxPrice, max_minutes: q.maxEta, avoid: q.avoid, usual: USUAL.test(text),
  };
}
