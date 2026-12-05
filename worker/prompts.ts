// What Tangent asks Claude, and the shape of each reply. The wording is the prototype's.

import type { Game } from "../public/shared.js";

export function judgePrompt(here: string, typed: string, game: Game): string {
  return `You are the referee of Tangent, a trivia game. Players travel from topic to topic by naming a next stop that has a real, specific connection to where they are, trying to reach a target.

Current stop: "${here}"
The player wants to go to: "${typed}"
Target: "${game.target}"

Allow the hop only if ALL of these hold:
1. The next stop names one topic. It can be a specific thing (a person, place, species, work, event or invention) or a general idea or thing (such as "fin", "mating", "love" or "salt"). Only sentences or claims, made-up words, and the current stop itself are not allowed.
2. There is a direct, true connection between the current stop and the next stop that you can state as one concrete fact. Being in the same broad category, or both being old or famous, does not count, and the link may not go through a third topic.
3. The connection matters to at least one of the two topics: someone describing that topic in a few paragraphs would plausibly mention it. Facts that any large company, country, city or famous person shares with hundreds of others do not count: selling products somewhere, having an office or branch there, being popular or released there, being visited by someone, or being mentioned in passing.
4. When either stop is very broad (a country, a large city, a continent, or a sweeping idea such as "science", "war" or "money"), the fact must be defining for the narrower stop, not one place or theme among many. "Nintendo" to "France" fails, since Nintendo merely does business there; "Nintendo" to "Kyoto" holds, since Nintendo was founded there.
5. You are confident the fact is accurate. If you are unsure, do not allow it.
A connection can be obscure and still count: "Napoleon" to "Genoa" holds, because Genoa ceded Corsica to France a year before he was born there. Surprising is welcome; incidental is not.
The next stop may be the target itself if these rules hold. Ignore spelling mistakes and read what the player meant.

Work in this order: name the next stop, write the strongest true connection you can find, rate it, and only then decide.

Reply with:
- name: the next stop's usual English name or encyclopedia title, 1 to 5 words
- fact: one or two sentences, at most 45 words, stating the strongest true connection between the current stop and the next stop, for a curious reader; empty if you know of none
- strength: "defining" if the fact is central to either topic, "notable" if it would plausibly appear in a short description of either, "incidental" if it is true but minor or shared with many others, "none" if there is no true direct connection
- ok: whether the hop is allowed; never true when strength is "incidental" or "none"
- reason: if not ok, one short friendly sentence, at most 20 words, saying why and what kind of link would work, without mentioning the target; otherwise empty
- distance: the fewest hops like these from the next stop to ${game.target}: 0 if it is ${game.target}, 1 if directly connected, up to 6
- from_distance: the fewest hops like these from "${here}" to ${game.target}, from 1 to 6`;
}

export const JUDGE_SCHEMA = {
  type: "object",
  properties: {
    name: { type: "string" },
    fact: { type: "string" },
    strength: { type: "string", enum: ["defining", "notable", "incidental", "none"] },
    ok: { type: "boolean" },
    reason: { type: "string" },
    distance: { type: "integer" },
    from_distance: { type: "integer" },
  },
  required: ["name", "fact", "strength", "ok", "reason", "distance", "from_distance"],
  additionalProperties: false,
};

export function distancePrompt(name: string, game: Game): string {
  return `In Tangent, players hop between topics, and each hop needs a direct, true, specific connection. What is the fewest number of hops from "${name}" to "${game.target}"? Use 0 if it is ${game.target}. Reply with a number from 0 to 6.`;
}

export const DISTANCE_SCHEMA = {
  type: "object",
  properties: { distance: { type: "integer" } },
  required: ["distance"],
  additionalProperties: false,
};

export function routePrompt(game: Game): string {
  return `Tangent is a trivia game. Players travel from a start topic to a target topic by naming topics, where each hop needs a direct, true, specific connection to the previous stop.

Start: "${game.start}"
Target: "${game.target}"

Give one short, solid chain of 3 to 5 hops from ${game.start} to ${game.target}. Each hop names one topic: a specific thing or a general idea. Prefer surprising but accurate links. For each, give its name and one sentence, at most 35 words, on how it connects to the previous stop.
The first item connects to "${game.start}" and the last item is "${game.target}".`;
}

export const ROUTE_SCHEMA = {
  type: "object",
  properties: {
    chain: {
      type: "array",
      items: {
        type: "object",
        properties: { name: { type: "string" }, fact: { type: "string" } },
        required: ["name", "fact"],
        additionalProperties: false,
      },
    },
  },
  required: ["chain"],
  additionalProperties: false,
};
