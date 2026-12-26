import { isMenuWord } from "@/domain/menu";
import { parseQuery, SIZES } from "@/domain/query";
import { hasFact } from "./facts";
import { chosenOption, asksForIdeas, comparedIn, extremeOption, isCorrection, isNo, isYes, newQuantity, NONE_OF, orderQuantity, wantsAllGone, wantsCancel, wantsList, wantsOneMore, wantsOthers, wantsSurprise } from "./intent";
import { closest, CRAVINGS, CUISINES, dishWords, EMPTY, ground, PIECES, type Reading, saysSomething, type Scene } from "./reading";

/**
 * THE RULES READER
 *
 * Fills in the same form as the language models, using only patterns. It takes no time and costs nothing, it is
 * always available, and it never invents anything. On its own it is the baseline the panel has to beat.
 */
const USUAL = /\b(?:usual|same as (?:last time|before)|hamesha wal[aie]|last time|same (?:thing |order |one )?again|(?:repeat|reorder)\b.*\border|my last order)\b/i;
const FOOD_WORDS = /\b(?:hungry|starving|bhook|food|khana|eat|dinner|lunch|order|something|kuch|surprise|suggest)\b/i;
const QUESTION = /^(?:is|are|does|do|what|which|who|how|why|can you|kya)\b|\?\s*$/i;
const GREETING = /^\s*(?:hi|hello|hey|namaste|thanks?|thank you|great|good (?:morning|afternoon|evening|night)|bye)\b[\s!.,]*(?:genie|there|thanks?|thank you|so much|bhai)?[\s!.]*$/i;
const TRACK = /\b(?:where|track|status|kahan|kaha|kab tak)\b|\bhow (?:much )?long(?:er)?\b|\bon (?:the|its) way\b/i;
/** The same question when nothing is on its way. It has to be about an order: "where can I get biryani" is not. */
const WHERE_IS_IT = /\btrack\b|\bwhere(?:'?s| is| are)? (?:my|the) (?:order|food|delivery)\b|\border (?:status|kahan|kaha)\b|\bstatus of my order\b|\bkahan hai\b/i;
const SHOW_CART = /\b(?:what'?s|what is|show|see|view)\b.*\b(?:cart|ticket|basket)\b|\b(?:how much|kitna)\b.*\b(?:total|hua|it)\b/i;
const CHECKOUT = /\b(?:preview|review|check ?out|that'?s all|bas itna|final (?:bill|order))\b|^\W*(?:(?:ok|no|haan)\W+)?(?:that'?s it|nothing else|i'?m done|done|bas(?: ho gaya| kar)?)\W*$/i;
const SWAP = /\b(?:swap|replace|change)\b\s+(?:the\s+)?(.+?)\s+(?:for|with|to)\s+(.+)|(\w+) ki jagah (.+)/i;
const INSTEAD = /(.+)\b(?:instead of|and not|not)\b\s+(?:the\s+|a\s+)?(.+)/i;
const REMOVE = /\b(?:remove|delete|take off|get rid of|without the)\b\s+(?:the\s+)?(.+)|\btake (?:the\s+)?(.+?) off\b|^(?:the\s+)?(.+?)\s+(?:hata|nikal) ?do\b/i;
const MORE = /\b(?:one more|another|ek aur)\s+(.+)|\bdouble (?:the\s+)?(.+)/i;
const EACH_NEW = /\b(?:make (?:the )?(.+?) (?:into )?)(\d{1,2}|two|three|four|five|six)(?: plates?)?\s*$/i;

/** True when no language model could add anything: a plain yes, "2", "make it two", "cancel my order". */
export type RulesReading = {
  reading: Reading; certain: boolean;
  /** No pattern fitted, so the rules have no opinion. They only count when nobody else answers. */
  silent?: boolean;
};

export function rulesReading(scene: Scene): RulesReading {
  const found = readActs(scene);
  return { ...found, reading: ground(found.reading, scene) };
}

/**
 * "Make that two and add something mild" is two messages in one. A form has room for one request, so whoever fills it
 * in forgets the other. Code cuts the message in half instead: the change to what is there, then the wish for more.
 */
export type Steps = { change: Reading; changeText: string; wish: Reading; wishText: string };
const WISH = "(?:add|get|give|bring|order|send|i(?:'d| would) (?:like|want)|i(?:'ll| will) have|i want|mujhe)\\b";
const CHANGE = "(?:remove|delete|take|make|cancel|change)\\b";
const THEN = "(?:\\s*[,.;]\\s*|\\s+)(?:(?:and|aur|also|then|plus|phir)\\s+)+";
const CHANGE_FIRST = new RegExp(`^(.+?)${THEN}(${WISH}.+)$`, "i");
const COUNT_FIRST = new RegExp(`^((?:make (?:it|that|them) )?(?:\\d{1,2}|one|two|three|four|five|six)(?: plates?| portions?)?)${THEN}(.+)$`, "i");
const WISH_FIRST = new RegExp(`^(${WISH}.+?)${THEN}(${CHANGE}.+)$`, "i");
export function twoSteps(scene: Scene): Steps | null {
  if (!scene.cart.length && !scene.orderRunning) return null;
  const read = (text: string) => rulesReading({ ...scene, text }).reading;
  const steps = (changeText: string | undefined, wishText: string | undefined, named: boolean): Steps | null => {
    if (!changeText || !wishText) return null;
    const [change, wish] = [read(changeText), read(wishText)];
    const changes = change.act === "quantity" ? change.quantity !== null : change.act === "remove" || (change.act === "cancel" && scene.orderRunning);
    return changes && (!named || change.target) && wish.act === "find" && saysSomething(wish) ? { change, changeText, wish, wishText } : null;
  };
  // "2 plates and also idli sambar": a number alone can only be about what is there. "Remove the dosa and the idli" is one step.
  const [, count, more] = COUNT_FIRST.exec(scene.text) ?? [];
  const counted = steps(count, more, false);
  if (counted) return counted;
  const [, first, second] = CHANGE_FIRST.exec(scene.text) ?? [];
  const [, before, after] = WISH_FIRST.exec(scene.text) ?? [];
  // "Add a naan and make it two" is about the naan, so there the change has to name its dish.
  return steps(first, second, false) ?? steps(after, before, true);
}

function readActs(scene: Scene): RulesReading {
  const { text, cart } = scene;
  const as = (part: Partial<Reading>, certain = false): RulesReading => ({ reading: { ...EMPTY, ...part }, certain });
  const food = readFood(text);
  const onTicket = (words: string) => closest(words, cart.map((i) => i.name));
  /** Every word they used is in this dish's name, so it can't mean another one. */
  const exactly = (words: string) => cart.find((i) => dishWords(words).length > 0 && dishWords(words).every((w) => dishWords(i.name).includes(w)))?.name;

  // An answer Genie offered itself, tapped or typed word for word. There is nothing left to interpret.
  const offered = optionNamed(text, scene.options);
  if (offered) return as({ act: "choose", option: offered }, true);
  if (hasFact(text) && !dishWords(text).some(isMenuWord) && !scene.orderRunning) return as({ act: "chat" }, true);

  if (comparedIn(text).length) return as({ act: "chat" }, true);
  if (isYes(text)) return as({ act: "confirm" }, scene.awaitingYes || cart.length > 0);
  if (/^\s*(?:no|nope|nahi|not now|no thanks?|no thank you|नहीं)\s*[.!।]*$/i.test(text)) return as({ act: "decline" }, true);
  const others = wantsOthers(text);
  if (others && scene.more) return as({ act: "find" }, true);
  if (others && cart.length && !scene.options.length) return as({ act: "swap" }, true);
  if (scene.options.length) {
    const best = !dishWords(text).some(isMenuWord) && extremeOption(text, scene.options);
    if (best) return as({ act: "choose", option: best }, true);
    const option = chosenOption(text);
    if (option && option <= scene.options.length) return as({ act: "choose", option, quantity: orderQuantity(text) > 1 && /\b(?:of|plates?)\b/i.test(text) ? orderQuantity(text) : null }, /^\W*(?:the |option |number )?\w+(?: one)?(?:,? please)?\W*$/i.test(text));
  }
  // "The second one" can only mean a list, and there is none.
  if (!scene.options.length && /^\W*(?:the )?(?:first|second|third|fourth|pehl[aie]|doosr[aie]|dusr[aie]|teesr[aie])(?: (?:one|wal[aie]))?(?:,? please)?\W*$/i.test(text)) return as({ act: "choose" }, true);
  if (scene.orderRunning && wantsCancel(text)) return as({ act: "cancel" }, /^\s*(?:please )?cancel (?:it|(?:my|the) order(?: from [\w' ]+ \d+)?)\W*$/i.test(text));
  if (scene.orderRunning && TRACK.test(text)) return as({ act: "track" }, /^\s*where is my order\W*$/i.test(text));
  if (!scene.orderRunning && WHERE_IS_IT.test(text)) return as({ act: "track" }, true);
  // "Cancel that and get me a dosa" is a new wish; "cancel the dosa" is not.
  const cancels = /\b(?:cancel|call off|radd)/i.test(text) ? !(food.dishes.length && isCorrection(text)) : wantsCancel(text) && !food.dishes.length;
  if (!scene.orderRunning && cancels && !wantsAllGone(text)) return as({ act: "cancel" }, /^\W*(?:(?:no|actually|please|ok|sorry|wait)\W+)*cancel\b.{0,20}$/i.test(text));
  if (SHOW_CART.test(text)) return as({ act: "show_cart" });
  if (CHECKOUT.test(text)) return as({ act: "checkout" }, /^\s*show me the order preview\W*$/i.test(text));

  // "Make it two" with nothing there: two of what?
  if (!cart.length && !scene.options.length && newQuantity(text) !== null && !food.dishes.length) return as({ act: "find" });
  if (!cart.length && REMOVE.test(text)) return as({ act: "remove" });
  if (cart.length) {
    if (wantsAllGone(text) && !food.dishes.length) return as({ act: "remove" }, true);
    const none = NONE_OF.exec(text)?.[1];
    if (none && !food.avoid.length && exactly(none)) return as({ act: "remove", target: exactly(none) });
    if (wantsOneMore(text)) return as({ act: "quantity", quantity: cart.at(-1)!.quantity + 1, target: cart.at(-1)!.name }, cart.length === 1);
    const swap = SWAP.exec(text);
    const instead = INSTEAD.exec(text);
    const [old, fresh] = swap ? [swap[1] ?? swap[3], swap[2] ?? swap[4]] : instead ? [instead[2], instead[1]] : [];
    if (old && fresh && (swap || /instead of/i.test(text) || onTicket(old))) return as({ ...readFood(fresh), act: "swap", target: onTicket(old) });
    if (/\bcheaper\b/i.test(text) && onTicket(text)) return as({ act: "swap", target: onTicket(text), cravings: ["cheap"] });
    const quantity = newQuantity(text);
    if (quantity !== null) return as({ act: "quantity", quantity, target: null }, cart.length === 1);
    const remove = REMOVE.exec(text);
    const removed = remove?.[1] ?? remove?.[2] ?? remove?.[3] ?? "";
    if (remove) return as({ act: "remove", target: onTicket(removed) }, cart.some((i) => same(i.name) === same(removed)));
    const more = MORE.exec(text);
    const moreOf = more && text.split(PIECES).filter((p) => dishWords(p).length).length < 2 && cart.find((i) => i.name === exactly(more[1] ?? more[2]!));
    if (moreOf) return as({ act: "quantity", target: moreOf.name, quantity: more[2] ? moreOf.quantity * 2 : moreOf.quantity + 1 });
    const each = EACH_NEW.exec(text);
    if (each && onTicket(each[1]!)) return as({ act: "quantity", target: onTicket(each[1]!), quantity: orderQuantity(`${each[2]} plates`) });
  }
  if (scene.options.length && !isNo(text)) {
    // "The special one" when only the plain one was offered is a new wish.
    const sizes = text.toLowerCase().split(/[^a-z]+/).filter((w) => SIZES.has(w));
    const match = closest(text, scene.options.filter((o) => sizes.every((s) => o.toLowerCase().includes(`(${s})`))));
    // Naming a dish that isn't in the option is a new wish, even when another word fits: "chicken bowl" is no "Chettinad Chicken".
    const fits = match !== null && dishWords(text).filter(isMenuWord).every((w) => dishWords(match).includes(w));
    const unique = fits && scene.options.filter((o) => closest(text, [o]) && dishWords(o).filter((w) => dishWords(text).includes(w)).length === dishWords(match).filter((w) => dishWords(text).includes(w)).length).length === 1;
    if (unique && !QUESTION.test(text)) return as({ act: "choose", option: scene.options.indexOf(match) + 1 });
  }
  if (isNo(text) && !saysSomething(food) && !isCorrection(text.replace(/^\W*(?:no+|never ?mind|chh?odo?)\b/i, ""))) return as({ act: "decline" });
  if (GREETING.test(text)) return as({ act: "chat" });
  if (!saysSomething(food) && (others || wantsList(text) || wantsSurprise(text))) return as({ act: "find" }, true);
  if (saysSomething(food) && !food.avoid.length && asksForIdeas(text)) return as({ ...food, act: "find" });
  if (QUESTION.test(text) && !/^can (?:i|you) (?:get|have|bring|add|send)|^(?:do you have|kya)\b/i.test(text)) return as({ act: "chat" });
  if (saysSomething(food) && !(cart.length && food.avoid.length && !food.dishes.length)) return as({ ...food, act: "find" });
  if (cart.length && food.avoid.length) return as({ act: "chat", avoid: food.avoid });
  return FOOD_WORDS.test(text) ? as({ act: "find" }) : { ...as({ act: "chat" }), silent: true };
}

const same = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** The number of the offered option this text repeats, in full or by its name alone, or null. */
function optionNamed(text: string, options: readonly string[]): number | null {
  const said = same(text);
  if (!said) return null;
  const whole = options.findIndex((o) => same(o) === said);
  if (whole >= 0) return whole + 1;
  const named = options.flatMap((o, i) => (same(o.split(" from ")[0]!) === said ? [i + 1] : []));
  return named.length === 1 ? named[0]! : null;
}

/** Nothing but names of things, and words for asking: "I want pizza and a coke". */
const ASKING = /\b(?:i|we|me|us|want|need|get|give|order|add|send|please|some|a|an|the|and|aur|with|plus|mujhe|chahiye|do|ek|one|two|three|four|five|\d+|plates?|of|for)\b/gi;
/** One word that is on no menu is a dish in "I want sushi", and just a word in "I feel a bit bored today". */
const WANTS = /\b(?:want|get|order|give|bring|send|add|have|eat|need|like|crav\w*|find|show|serve|sell|chahiye|khana|khila\w*|mangwa\w*|manga\w*|de ?do|do you)\b|चाहिए|खाना/i;
function onlyDishes(text: string): boolean {
  const words = text.toLowerCase().replace(ASKING, " ").split(/[^\p{L}]+/u).filter(Boolean);
  return words.length > 0 && words.length <= 5 && words.every((w) => dishWords(w).length === 1);
}

/** The food a piece of text asks for: "ek butter chicken aur do jeera rice, 300 ke andar". */
function readFood(text: string): Reading {
  const q = parseQuery(text);
  const named = /\bfrom\s+(?:the\s+)?([a-z][\w' ]+?\d+)\b/i.exec(text)?.[1] ?? null;
  const cuisine = CUISINES.find((c) => text.toLowerCase().includes(c.toLowerCase())) ?? null;
  const known = q.terms.filter((t) => isMenuWord(t) || t === "curry");
  const cravings = CRAVINGS.filter((c) => q.terms.includes(c) || (c === "sweet" && q.terms.includes("dessert")) || (c === "fast" && q.terms.some((t) => t === "quick" || t === "fastest")) || (c === "cheap" && q.terms.some((t) => /^cheap/.test(t))));
  const mild = /\b(?:less|not (?:too|so|very)) spicy\b|\bkam (?:teekha|mirchi)\b/i.test(text);

  const pieces = named ? [] : text.split(PIECES).filter((p) => dishWords(p).length > 0);
  // "Pizza and a coke" is on no menu here, but it is still an order. "My wife and kids" is not.
  const many = pieces.length > 1 && (dishWords(text).some(isMenuWord) || onlyDishes(text));
  // "Chinese" and "south indian breakfast" are cuisines, not dishes.
  const inCuisine = new Set(cuisine === "Biryani" ? [] : (cuisine?.toLowerCase().split(" ") ?? []));
  const wordsOf = (piece: string) => {
    const words = dishWords(piece).filter((w) => !inCuisine.has(w));
    const onMenu = words.filter(isMenuWord);
    // "Fish taco" is a dish nobody makes. With more strange words than that, they are the sentence around the dish.
    return onMenu.length && words.length - onMenu.length > 2 ? onMenu : words;
  };
  const dishes = many
    ? pieces.map((p) => ({ name: wordsOf(p).join(" "), quantity: orderQuantity(p) })).filter((d) => d.name)
    : known.length || (!cravings.length && !cuisine && ((wordsOf(text).length === 1 && wordsOf(text)[0]!.length > 2 && (onlyDishes(text) || WANTS.test(text) || asksForIdeas(text))) || (wordsOf(text).length === 2 && onlyDishes(text))))
      ? [{ name: wordsOf(text).join(" "), quantity: orderQuantity(text) }].filter((d) => d.name && !named)
      : [];
  return {
    ...EMPTY, act: "find", dishes, cuisine: cuisine === "Biryani" ? null : cuisine, restaurant: named, cravings: mild ? ["mild"] : cravings,
    max_price: q.maxPrice, max_minutes: q.maxEta, avoid: q.avoid, usual: USUAL.test(text),
  };
}
