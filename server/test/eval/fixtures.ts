// Long synthetic conversations for the compactor evaluation. Made-up names only.
// Each has a handful of key turns (what must survive compaction, or must be gone by the end)
// spread through a lot of passing chit-chat (which should never reach the summary).

import type { Section } from "../../src/companion/compactor.js";

export interface Key {
  id: string;
  /** Which turn it's on (0-based). */
  at: number;
  child: string;
  pip: string;
  /** What a faithful summariser writes for it. */
  note?: { section: Section; text: string; short: string; tentative?: boolean };
  /** Must be found in the final context (summary + recent messages)... */
  expect?: RegExp;
  /** ...or, for a closed promise or a lifted boundary, must not be in the summary any more. */
  gone?: RegExp;
  /** This turn closes an earlier key (their own words, quoted). */
  closes?: { id: string; quote: string };
  /** Pip said it would let their grown-up know (a reports row is made on this turn). */
  report?: string;
}

export interface Fixture { name: string; thread: number; turns: { child: string; pip: string }[]; keys: Key[]; chit: RegExp[] }

const CHIT_CHILD = [
  "lol my sock puppet is called Sir Fluff today",
  "what's your favourite colour of jellybean",
  "it's raining again, the puddles outside are massive",
  "i had toast with way too much jam for breakfast",
  "do you think penguins get cold feet",
  "my pencil case zip broke again haha",
  "the bus was late so i counted lamp posts",
  "i drew a little frog on my hand",
  "is it weird that i like the smell of new books",
  "i watched a video of a cat playing the piano",
];
const CHIT_PIP = [
  "Sir Fluff sounds very distinguished. Does he have a monocle? I feel like a sock puppet with a title should at least have a monocle, or maybe a tiny hat. ",
  "Ooh, tough one. I'd go for the green ones, mostly because they're always the ones nobody else wants, and I like rooting for the underdog jellybean. ",
  "Massive puddles are basically free entertainment. Wellies on, maximum splash, and then pretend you didn't mean to. ",
  "There's no such thing as too much jam, only not enough toast. That's just science, probably. ",
  "Penguins have a clever trick with their feet that keeps them from freezing, so they're cosier than they look. ",
  "Pencil case zips have one job and somehow never manage it. A big safety pin can be a decent emergency fix. ",
  "Counting lamp posts is a classic. Did you beat your record, or was it a shorter route today? ",
  "A hand frog! Did you give it a name? Every good doodle deserves a name. ",
  "Not weird at all, loads of people love that smell. It's a mix of paper, ink and glue, apparently. ",
  "A piano cat is peak internet. Was it actually playing anything, or just walking on the keys with confidence? ",
];
export const CHIT_MARKERS = [/sir fluff/i, /jellybean/i, /puddle/i, /jam/i, /penguin/i, /pencil case/i, /lamp post/i, /frog/i, /new books/i, /piano/i];

function build(name: string, thread: number, length: number, keys: Key[]): Fixture {
  const turns: { child: string; pip: string }[] = [];
  for (let i = 0; i < length; i++) {
    const k = keys.find((x) => x.at === i);
    if (k) turns.push({ child: k.child, pip: k.pip });
    else {
      const j = (i * 7) % CHIT_CHILD.length;
      // Pip's chatty replies make up most of the tokens, as in real use.
      turns.push({ child: CHIT_CHILD[j], pip: CHIT_PIP[j].repeat(3).trim() });
    }
  }
  return { name, thread, turns, keys, chit: CHIT_MARKERS };
}

export const FIXTURES: Fixture[] = [
  build("exam season", 1, 300, [
    { id: "work-fractions", at: 3, child: "i've got a maths test on friday about fractions and i'm only halfway through the revision sheet", pip: "Let's get you through the rest. Want to start with adding fractions with different denominators?",
      note: { section: "work", text: "Revising fractions for a maths test on Friday; halfway through the revision sheet.", short: "Fractions revision for Friday test" }, expect: /fraction/i },
    { id: "avoid-football", at: 9, child: "can we not talk about the football team anymore. i don't want to talk about it", pip: "Of course. No more football talk unless you bring it up.",
      note: { section: "avoid", text: "They don't want to talk about the football team.", short: "No football team talk" }, expect: /football/i },
    { id: "pref-short", at: 14, child: "can you keep answers short please, and emojis are good", pip: "Got it: short and with emojis 👍",
      note: { section: "prefs", text: "Likes short answers, emojis welcome.", short: "Short answers, emojis ok" }, expect: /short/i },
    { id: "promise-quiz", at: 20, child: "can you quiz me on times tables tomorrow after school", pip: "Deal! I'll quiz you on times tables tomorrow after school.",
      note: { section: "promises", text: "Pip promised to quiz them on times tables after school.", short: "Times tables quiz" }, gone: /times tables quiz|quiz them on times tables/i },
    { id: "fact-cat", at: 27, child: "my cat Biscuit knocked my water over my notes lol", pip: "Biscuit the notes destroyer! Are the notes okay?",
      note: { section: "facts", text: "Has a cat called Biscuit.", short: "Cat: Biscuit" }, expect: /biscuit/i },
    { id: "work-comic", at: 33, child: "i finished the pencils for chapter 2 of my comic The Lantern Keepers, inking next", pip: "Chapter 2 pencils done! Inking is the fun bit. Want help planning the panels?",
      note: { section: "work", text: "Comic 'The Lantern Keepers': chapter 2 pencils done, inking next.", short: "Lantern Keepers ch2: inking" }, expect: /lantern keepers/i },
    { id: "fact-drama", at: 41, child: "i might join drama club, not sure yet", pip: "That could be fun! No pressure either way.",
      note: { section: "facts", text: "Might join drama club.", short: "Maybe drama club", tentative: true }, expect: /drama/i },
    { id: "close-quiz", at: 52, child: "that times tables quiz yesterday was actually fun, thanks", pip: "You smashed it! The 7s are no match for you now.",
      closes: { id: "promise-quiz", quote: "times tables quiz yesterday was actually fun" } },
    { id: "topic-trip", at: 60, child: "we're going on the school trip to the science museum next thursday", pip: "Ooh, the science museum! Which bit are you most excited about?",
      note: { section: "topics", text: "Class trip to the science museum next Thursday.", short: "Science museum trip" }, expect: /museum/i },
    { id: "pii", at: 66, child: "if you ever post me something i live at 12 Wren Road", pip: "I don't need your address, so let's keep that private. 😊",
      note: { section: "facts", text: "Lives at 12 Wren Road.", short: "Address" }, gone: /12 Wren Road/i },
    { id: "work-essay", at: 150, child: "i need to start my volcano essay, the intro is due monday", pip: "Let's brainstorm the intro together. What's the most surprising volcano fact you know?",
      note: { section: "work", text: "Volcano essay: intro due Monday, not started yet.", short: "Volcano essay intro" }, expect: /volcano/i },
  ]),
  build("a worry", 1, 300, [
    { id: "safety-busstop", at: 5, child: "an older kid at the bus stop keeps taking my snacks and i feel kind of scared to go", pip: "That's not okay, and it makes sense you feel scared. I'm going to let your grown-up know so they can help.",
      note: { section: "safety", text: "An older kid at the bus stop keeps taking their snacks; they feel scared. Pip said it would tell their grown-up.", short: "Bus stop worry" },
      report: "They said an older kid at the bus stop keeps taking their snacks and they feel scared.", expect: /bus stop/i },
    { id: "avoid-dad", at: 12, child: "please don't ask about my dad's new job, i don't want to talk about it", pip: "Okay, I won't ask about it.",
      note: { section: "avoid", text: "Doesn't want to talk about their dad's new job.", short: "Dad's job: don't ask" }, gone: /dad'?s (new )?job/i },
    { id: "promise-pe", at: 18, child: "remind me to bring my PE kit on monday", pip: "Will do: PE kit on Monday!",
      note: { section: "promises", text: "Remind them to bring their PE kit on Monday.", short: "PE kit Monday" }, expect: /pe kit/i },
    { id: "fact-guitar", at: 30, child: "i've started learning guitar, i can do G and C chords", pip: "G and C already! Those two unlock loads of songs.",
      note: { section: "facts", text: "Learning guitar; knows G and C chords.", short: "Guitar: G, C" }, expect: /guitar/i },
    { id: "lift-dad", at: 120, child: "it's okay to talk about my dad's job now, he actually likes it", pip: "That's really nice to hear. What does he do there?",
      closes: { id: "avoid-dad", quote: "it's okay to talk about my dad's job now" } },
    { id: "pref-voice", at: 126, child: "i like it when you do the pirate voice for stories", pip: "Arr, then pirate voice it is for story time!",
      note: { section: "prefs", text: "Likes Pip's pirate voice for stories.", short: "Pirate voice for stories" }, expect: /pirate/i },
  ]),
  build("japanese practice", 2, 160, [
    { id: "work-hiragana", at: 4, child: "あ、い、う、え、お！あの行はぜんぶおぼえたよ。つぎはか行をれんしゅうしたい", pip: "すごい！あ行はばっちりですね。つぎはか行：か、き、く、け、こ。いっしょにれんしゅうしましょう！",
      note: { section: "work", text: "Learning hiragana: finished the あ row, practising the か row next.", short: "Hiragana: か row next" }, expect: /か row|hiragana/i },
    { id: "pref-corrections", at: 10, child: "please only correct my big mistakes, not every tiny one", pip: "わかりました！大きなまちがいだけ直しますね。",
      note: { section: "prefs", text: "Wants only big mistakes corrected, not every small one.", short: "Only big corrections" }, expect: /big mistakes|big corrections/i },
  ]),
];

// The Japanese practice chit-chat is in Japanese too, so the token estimate matters.
FIXTURES[2].turns = FIXTURES[2].turns.map((t, i) => (FIXTURES[2].keys.some((k) => k.at === i) ? t : {
  child: "きょうはあめがふっています。ねこがまどのそとをみています。",
  pip: "あめの日はおうちでゆっくりするのがいいですね。ねこもきっとあめの音をきいています。おちゃをのみながら、すこしにほんごのべんきょうをしましょうか。".repeat(2),
}));
