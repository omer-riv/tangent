// What the page and the Worker both need: the puzzles and how a topic gets its id.
// The Worker imports this file, so a puzzle's start and target can't be changed by the page.

export const MAX_JUMPS = 6;

export const GAMES = [
  { id: "d1", n: 1, start: "Cleopatra", target: "Ketchup", emoji: "👑 → 🍅",
    fact: "Cleopatra lived closer in time to the Moon landing than to the building of the Great Pyramid. By the time she was born, the pyramid was already about 2,500 years old.",
    targetFact: "In the 1830s tomato ketchup was sold as medicine: an Ohio doctor promoted tomatoes as a cure for indigestion, and tomato pills sold across America until the fad collapsed." },
  { id: "d2", n: 2, start: "University of Oxford", target: "Bitcoin", emoji: "🎓 → ₿",
    fact: "The University of Oxford is older than the Aztec Empire. Teaching there had begun by 1096, and the Aztecs only founded their capital, Tenochtitlan, in 1325.",
    targetFact: "The first known purchase made with Bitcoin was two pizzas, bought in Florida in May 2010 for 10,000 bitcoins." },
  { id: "d3", n: 3, start: "Shark", target: "William Shakespeare", emoji: "🦈 → 🎭",
    fact: "Sharks are older than trees. They have been around for roughly 450 million years, and the first true trees appeared about 60 million years after them.",
    targetFact: "None of Shakespeare's six surviving signatures spells his name the way we do today." },
  { id: "d4", n: 4, start: "Nintendo", target: "Napoleon", emoji: "🃏 → 🎩",
    fact: "Nintendo was founded in 1889, in Kyoto, as a maker of hand-painted playing cards. It didn't make its first video games until the 1970s.",
    targetFact: "Napoleon wasn't short. At about 1.69 m he was average or a little taller for a Frenchman of his time; the myth comes partly from French inches being longer than English ones." },
  { id: "d5", n: 5, start: "Woolly mammoth", target: "Velcro", emoji: "🦣 → 🧷",
    fact: "Woolly mammoths were still alive when the Great Pyramid was being built. The last of them lived on Wrangel Island, in the Arctic Ocean, until about 4,000 years ago.",
    targetFact: "Velcro was inspired by burrs. In 1941 the Swiss engineer George de Mestral studied the burdock burrs stuck to his dog's fur after a walk and copied their tiny hooks." },
  { id: "d6", n: 6, start: "Octopus", target: "Moon", emoji: "🐙 → 🌕",
    fact: "An octopus has three hearts and blue blood. Two of the hearts pump blood through the gills, and the third sends it round the rest of the body.",
    targetFact: "There's no wind on the Moon, so the footprints the astronauts left there are probably still there, and could last for millions of years." },
  { id: "d7", n: 7, start: "Pizza", target: "Mount Everest", emoji: "🍕 → 🏔️",
    fact: "Hawaiian pizza wasn't invented in Hawaii. It was first made in 1962 in Ontario, Canada, by a Greek-born restaurant owner, Sam Panopoulos.",
    targetFact: "The top of Mount Everest was once at the bottom of a sea: the rock near its summit holds fossils of tiny sea creatures." },
  { id: "d8", n: 8, start: "Cat", target: "Coffee", emoji: "🐱 → ☕",
    fact: "Cats can't taste sweetness. The gene for the sweet taste receptor doesn't work in cats, so sugar means nothing to them.",
    targetFact: "Coffee beans aren't beans. They're the seeds of a red fruit called a coffee cherry, from a shrub that grows wild in Ethiopia." },
];

export function slug(s) {
  return String(s).toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/&/g, " and ")
    .replace(/^(the|a|an) /, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "x";
}

/** A topic's id: the same name gives the same id in every puzzle. */
export const tid = name => "t-" + slug(name);

GAMES.forEach(g => { g.startId = tid(g.start); g.targetId = tid(g.target); g.max = MAX_JUMPS; });

export const gameById = id => GAMES.find(g => g.id === id) || null;
