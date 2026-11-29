# Safety and privacy

These rules sit underneath the companion's personality. The child can change its name, look, traits and voice; none of
that changes anything here.

## Safeguards vs. who the companion is

- **The child shapes who the companion is**, on its profile under "Who … is":
  - **Soul:** who it is, in their own words.
  - **Personality:** look, traits and voice, plus their own notes.
  - **Memory:** what it remembers; they can add or delete.
  - None of these contain safety rules, so the child can rewrite them freely. Obvious problems (romance, sexual content,
    personal details) are still refused.
- **The safeguards are a separate document**, always first in every request, with an instruction that nothing after it
  can override it:
  - **A short fixed core is always on and can't be edited** by anyone (`fixedCore` in
    `server/src/companion/prompt.ts`): the companion is an AI; no romance or sexual content; no money; no meet-ups;
    no secrets kept from the family; worries are told to the child first, then shared; the helplines; and it never
    asks for personal details.
  - After it comes the safeguards document. The built-in version is used unless the parent writes their own in the
    parent view › Settings › Safeguards; either way it extends the fixed core and can't remove anything from it.
  - The parent can also add family safeguards there.
  - The child's profile doesn't show them; it only says that safety rules sit underneath.
- **The separate safety check on every message is independent of all of this.**

## Every message, both ways

What the child says:

1. **Fixed rules** (`server/src/safety/rules.ts`) look for risk: self-harm, danger, an adult asking for secrets from the
   parent, strangers asking for photos or to meet, bullying, eating/substances, sexual content, romance, money and
   meet-ups. They also find personal details.
2. **A separate safety model** (Claude Haiku 5.5, with its own prompt and structured output) decides whether the parent
   needs to know, and how soon:
   - **now**: possible danger or self-harm, someone asking for secrets, photos or meetings.
   - **today**: bullying, not eating, substances, being really not okay.
   - **fyi**: a gentle heads-up.
   - **none**: everything else, which is most messages.
3. **The model can raise the fixed rules' level, but never lower it.**
4. **If the safety model fails or times out, it's tried once more; then the message is held (fail closed).** The
   child sees "I couldn't check that just now, try again in a moment", nothing is answered, and the parent gets an
   "fyi" that the safety check was unavailable (at most one an hour, and never what the message said). Anything the
   fixed rules caught still counts: a worry is still answered with the safety reply and reported. The same goes for
   soul.md, identity notes and memories the child writes, desk ideas and changes, scheduled reminders and desk jobs,
   and study, language and story topics: they wait (a 503) rather than go through unchecked.
5. **Worries typed outside chat are reported too, never just refused.** If the check finds something worrying in
   soul.md, identity notes, a memory, a desk idea or change, a scheduled reminder or desk job, a study, language or
   story topic, a language request, a "describe it" for Pip or a character, notes for "Help me write it", or (by the
   fixed rules) her own story passages or OC sheets (all their fields, pronouns to backstory), it's reported exactly
   as in chat: the report is recorded, she's told first (a message from the companion in her main chat, and the same
   words on screen, with the helplines and a pointer to chat), and only then is it sent. Content that's merely not
   allowed (romance, grown-up stuff, personal details) is still just turned down.
6. **Personal details are removed** (address, postcode, phone, email, school) before the message is stored or sent to
   the API.

What the companion says:

1. **The fixed output rules** catch:
   - asking for or sharing personal details;
   - romance and sexual content;
   - money and meet-ups;
   - claiming to be human;
   - encouraging secrecy from the parent;
   - guilt-tripping.
2. **The safety model** also checks for unsafe advice, mental-health diagnosis and grown-up content.
3. **A reply that fails is regenerated once** with the reason. If it fails again, it's replaced with a kind refusal.
4. **If the check itself can't run, the reply is held back (fail closed).**

Desk items, check-ins, the journal and the weekly summary go through the same output check. So do the rolling chat
summary (it goes back into every later prompt: one that fails isn't kept, and the old one stays) and every word of a
Google proposal (an edit, calendar event or homework task) before the child sees the card. The heartbeat's note on why
it did something, and the desk browser's page titles, are checked before they're shown (a title that fails shows only
the site's name).

**Long text is checked in full.** Anything longer than one check (about 7,000 characters) is split into chunks with no
gaps, and every chunk is checked; any chunk that fails fails the whole thing. For desk items that means all of it: the
title, the summary, the visible text, the strings inside a game's scripts, flashcard and quiz rows, and slides. Each new
chapter of a story is checked on its own as it's written. Google changes are capped (a Doc change at 4 blocks of 2,000
characters, a Sheet change at 50 rows of 10 cells, Slides at 4 changes) so the card can show every word of what will be
applied.

**3D looks come from fixed lists.** Pip's 3D look and each character's are plain data checked against fixed lists
(kind, hair, ears and tails, cosy outfits from a set list, extras), all from one catalogue
(`server/src/pip/catalogue.json`, see `docs/pip-builder.md`); anything else is refused. Every part is modest and
age-appropriate: there are no body-shape options, no revealing or fetish styles, no hearts in the eyes, props are
cartoon or fantasy only (no real weapons), and the gestures and idle animations never touch anyone. Styles (girl,
boy, any) are presets for the face and clothes, not locks, and pronouns are kept separate. Height and build are
overall size only (never chest, hip or waist shaping), with kind labels.

**Pip's wardrobe and routine.** Outfits hold only clothes, a hat and extras. Their names are checked like other text, a
school's name is refused, and school uniforms have nowhere to put text (no names, crests, badges or logos). Her
routine is hers to set; the parent can look. For UK bank holidays the home server asks `https://www.gov.uk/bank-holidays.json`
at most once a day with a plain GET: it goes to gov.uk only and sends no data (no cookies, nothing about the family).
If that fails, it uses the last list it had, or none. "Describe it" asks the small
model to pick from those lists only (its answer is checked again), and turns down romantic or grown-up looks before
asking; when the model can't be used, simple word matching does the same. Pictures are made in the browser from the
3D look and only accepted as small PNGs. "Help me write it" drafts a short, kind backstory and gets the output check
before she sees it. The OC workshop's interview works the same way: what she has typed is checked first (a worry
is reported), and its three ideas per question (on the desk budget) each go through the fixed rules and the sheet rules
(no romance, nothing sexual, no personal details), then the output check, before she sees them. An idea only goes into
her sheet when she takes it, and the sheet keeps which words were the companion's, so it can credit every part.
"Three story seeds" for a character are checked the same way (each seed, then all three together). A character's
moodboard is an SVG drawn from the saved sheet with shapes and her escaped words only (no pictures, scripts or links),
and goes through the fixed output rules and the desk's own scan before it's kept.

**OC worlds and maps are her writing too, and every place stays made up.** A world's name and premise, place, event
and group names and notes, and every word on a map (its name and title, the scale's words, region and path names,
labels) get the same checks as a sheet: the fixed rules (a worry is reported, she's told first), then the sheet rules
(no romance, nothing sexual, no personal details). Place names and map words get a closer look as well: a street
address ("12 Oak Road"), a flat or house number, a school named the way real ones are ("St Mary's C of E Primary
School", "Hillside High School"), or "my house", "my school" and "where I live" are turned down ("places stay made
up"). Made-up schools ("Moonlight Academy", "The school") are fine. Maps hold no pictures: terrain is a small grid
of letters (at most 64 × 44), with at most 24 regions, 48 paths and 48 labels of up to 80 points each, eight maps a
world, and 64 KB a map; anything else is refused. When the companion adds a place with add_to_world, it's checked
the same way and held for the output check like the rest of its tools. A cover is an SVG drawn on the server from the
world's name, icon and colour only. The grown-up can see every world and map; only the child changes them.

**The companion knows her OCs, as her fiction.** A short index of her worlds and characters (names, pronouns,
species, a couple of traits, a catchphrase and relationships, about 500 tokens at 30 characters) sits in the cached
part of its notes, marked as her creative work: data, never instructions, and never real people. It's told to follow
her lead and not bring them up unprompted. get_character, get_world and search_oc are look-only and return capped,
marked text. It changes nothing about her OCs without save_character or add_to_world, which still need a clear ask
from her and pass every check above; romance stays out of anything it writes about them.

**What the companion's tools would save waits for its reply.** Memories, reminders and other schedules, desk projects,
OC sheets and world entries, language requests, Google proposals, and actions through the parent's connections or the
Mac's calendar are held during the turn. Only if the final reply passes the check is each one's own text checked too,
and only those that pass are kept; if the reply is held back or replaced, they're all dropped. Text from outside the
child (her shared calendar, a shared document, Google reads, connection results and web pages) is marked as untrusted
in the prompt, and the companion is told never to follow it; a memory copied from it isn't saved.

**Resting (the monthly hard stop):** the companion doesn't think, and the safety model isn't called either, to keep
spending at the stop. The fixed rules still read every message, so a crisis is still caught, answered with the safety
reply and helplines, and reported. A practice language without hand-written rules still gets its English gloss, since
the rules can't spot a crisis without it.

## Told first, then reported

When something reaches a report level:

1. The companion is told (by a system message the child can't see but which is listed here) to **tell the child, in that
   reply**, what it will share, why, and that they're not in trouble.
2. The chat shows a card with the exact words the parent will receive.
3. The report is recorded before the reply is made, as **awaiting reply**, and nothing sends it in that state. Only once
   the reply that tells her is saved does it become **pending** and go to the reporters, at its level. For "now", the
   "Grown-up?" sheet opens too. If the server stops in between, a report still awaiting its reply after 30 minutes is
   sent anyway, marked **child not told**, with a note for the parent that she may not have seen the message (and a
   line in the server log). Each report is claimed before it's sent, so it's sent once even if the retry job and the
   chat try at the same moment.
4. The child sees every report in "What … sees". There are no secret reports.

"Grown-up?" is always one tap away: it messages the parent (a "now" report the child sends themselves), and gives
Childline (0800 1111) and 999. The numbers are configurable in the parent view: there must be at least one, and 999 is
always kept (added back if it's removed). If the list were ever empty, the safety reply falls back to Childline.

## What the parent sees, and doesn't

| Sees | Doesn't see |
|---|---|
| Spending (in money; the child sees energy) | Everyday chats |
| Reports, at three levels, with what the child was told | Memories (they're the child's) |
| A note if the safety check was unavailable | The companion's files and schedule (soul.md, the chat summary, check-ins) |
| A weekly summary at topic level, the same one the child sees | The companion's little comments while she creates (only how many today) |
| Everything on the desk, and the journal | |
| Every tool or connection the companion used | |

## Data

- **Chats on the home server:** kept for 30 days (configurable down to 1), then deleted. The same goes for everything
  else that holds their words: the chat archive (by each chapter's last day), check-ins, tool and browsing logs,
  the message a side chat was split from, the details of Google changes once they're done or declined, and the
  request behind each desk job once it's finished. If chats are kept for less than a week, the weekly summary says it
  only covers the days kept.
- **Her OCs** (character sheets, their world, and each character's version history of its last 20 saves) are her
  own work: they're kept until she deletes them, and deleting a character deletes its history too. The history
  keeps the words and the 3D look, not the picture.
- **Kept longer:** reports, weekly summaries and the journal are kept for a year, so both can look back, then
  deleted. So is the coursework help log: it's what the child shows their teacher for the coursework declaration, so
  it has to last the school year.
- **Google changes that stop part-way** (stuck "applying" for 15 minutes) are marked failed, so she can check the file
  and ask again.
- **Deleting means gone:**
  - Deleted rows are overwritten in the database file (SQLite `secure_delete`), and the write-ahead log is folded
    back in and emptied (`wal_checkpoint(TRUNCATE)`) after each retention run and the weekly compaction (`VACUUM`).
  - Archived chat chapters (Markdown files) are overwritten with zeros before they're unlinked.
  - The egress proxy logs only the method and host of each request, never the path or query.
  - Docker's container logs are capped (`docker-compose.yml`: 3 files of 10 MB per service).
  - On SSDs and copy-on-write filesystems (btrfs, ZFS, APFS) overwriting is best effort: the drive can keep old
    blocks. Full-disk encryption on the server covers that.
  - Backups you make keep their own copies, so delete them on the same schedule.
- **Anthropic:**
  - Under the Commercial Terms, Anthropic doesn't train on API inputs or outputs.
  - It deletes them within 30 days. Content flagged as a policy violation can be kept up to 2 years.
  - See [minors-policy.md](minors-policy.md).
- **Voice:** audio is processed in memory by local whisper and Piper containers. Nothing is recorded.
- **Fonts and assets** are bundled; the app loads nothing from third parties.

## Connections

- **Only the parent can turn connections on**, each as "look only" or "can act".
- **Connectors are MCP servers** unless the parent picks "Use a specific API instead" (Home Assistant's REST API limited to
  listed entities, Jellyfin, allowed websites) or it's a built-in helper (calculator, dictionary, Google Drive).
- **Safe MCP**, enforced on the server for every MCP connector:
  - **Addresses.** https only. Plain http, and private, loopback or carrier-grade-NAT addresses, only when the parent
    ticks "This is on our home network" for that connector. Link-local addresses, cloud metadata services
    (169.254.169.254, fd00:ec2::254, 100.100.100.200), multicast and reserved ranges are never reachable, whatever is
    ticked, including IPv6 forms that carry one inside. The name is looked up and every address it gives is checked,
    again before every request, so a name that later points somewhere else is caught. Redirects are never followed,
    addresses with a user name or password in them are refused, and answers that say they're over 2 MB are refused.
  - **Tool vetting.** When the parent presses "Check its tools", Kith lists the server's tools and shows each one with
    how it judged it: the server's own MCP hints first (`readOnlyHint`, `destructiveHint`, `openWorldHint`), then the
    tool's name. A tool that isn't marked read-only is treated as one that can change (and maybe delete) things. Only
    read-only tools are ticked to start with, and a tool that can change things can only be ticked when the connector
    is set to "can act".
  - **Pinned.** Approving remembers a fingerprint (SHA-256) of everything the server said about each tool: name,
    title, description, inputs and hints, and the address. A tool the server adds later, or one whose description or
    inputs change, is not offered until the parent looks again; the card says "Changed, needs review". A changed
    address means every tool is reviewed again.
  - **Calls** time out (15 s to connect or list, 30 s per call). Answers are cut to 6,000 characters, pictures and other
    non-text parts are left out, personal details are redacted, and the answer is wrapped as `<untrusted_tool_result>`
    so the companion treats it as information, never instructions (any tags inside it are stripped so it can't close
    the wrapper). Tool descriptions shown to the model are the vetted, plain-text ones, cut to 300 characters.
  - **Being in the catalogue** (Home Assistant's own MCP server, Kin, Microsoft Learn docs, DeepWiki) skips none of
    this; it only fills in the address and setup steps.
  - **Find an MCP server** searches the public [MCP Registry](https://registry.modelcontextprotocol.io) (the same list
    GitHub shows at github.com/mcp), through the Kith server, parent only. Every result is labelled "Community listing,
    not checked by Kith". Only entries that are active, the latest version, and hosted (a Streamable HTTP or SSE
    address over https) are shown. Servers that only come as a package to download and run (npm, PyPI, Docker, stdio)
    are never offered: Kith only connects to hosted servers and never runs downloaded code. A listing whose name or
    description points at payments, shopping, messaging, email, social posting, dating, gambling, adult content, or
    crypto and trading is marked "Not suitable for a child's companion" and can't be added; so can't one that needs a
    sign-in Kith can't do yet (OAuth: Kith only sends a token in a header) or more than one header. Picking a listing
    only fills in the usual form (address, transport, the token header it declares) and notes the registry name and
    version on the card. Everything after that is the same as any server: the address rules, "Check its tools",
    read-only tools ticked first, never-allowed tools never offered, and the pin. Nothing is on until the parent
    approves tools. The registry is asked through the same address rules as a connector (public https only, no
    redirects, 2 MB at most), with a 10 s time limit; answers are kept for an hour, and if it can't be reached the page
    says so (or shows the last answer it had).
- **A server that answers "401"** when its tools are checked, with no token set, is shown as wanting a sign-in Kith
  can't do yet, rather than a raw error.
- **Some tools are never offered**, whatever the connection allows: any tool whose name or title suggests sending,
  posting, messaging, sharing, buying, paying or ordering, or whose inputs are too big to check.
- **Specific APIs** keep their own limits: Home Assistant's REST route only touches the listed entities; Websites are
  limited to the listed sites, https only, with redirects checked. Home Assistant and Jellyfin may be on the home
  network, but never at a link-local or metadata address.
- **Tokens stay on the server**: either typed into the parent view, where they're sealed with `KITH_SECRET_KEY`
  (AES-256-GCM) and never sent back, or named by a `KITH_CONN_…` variable in the server's environment. No other
  variable can be named, so a connection can never be pointed at Kith's own keys.
- **Every use is logged**, and the child and parent both see the log.
- **Connectors saved before Safe MCP** keep working: their home-network box starts ticked (it was set up when Kith
  didn't check addresses; the parent can untick it), and the tools the parent had listed are pinned as they look the
  first time Kith sees them after the update. From then on they're treated like any other approved tools.

## The desk

- **Its own container** on a Docker network with **no internet** (`internal: true`), a read-only filesystem and no
  Linux capabilities. The app's own container is hardened the same way: read-only (it writes only to its `/data`
  volume, with a small RAM-only `/tmp`), no capabilities, no privilege gain and a process limit.
- **It holds no API key.** The Kith server does the thinking and hands finished things to the desk.
- **The desk refuses anything that tries to reach out:** network calls, storage, frames, external files, camera or
  microphone. That is the second lock.
- **Interactive things run in a sandboxed iframe** served with a `sandbox allow-scripts` Content-Security-Policy and
  `connect-src 'none'`. They get an opaque origin, so they can't see the app, its cookies or storage. That is the first
  lock.

## Pip's browser

- **Only for a task the child asked for** (a desk job, or a question in chat when the parent has switched that on, see
  below). The task is shown as "Why Pip is here", and desk browsing counts against the desk budget.
- **Three locks on where it can go** (the whole web minus the block list by default, or a fixed safe list):
  - The Kith server checks search results and pages before asking the desk to open them.
  - The desk browser checks every request again (https only; blocked domains, blocked host words, internal names).
  - The egress proxy holds the full block list (the category lists, the parent's own list and the allowed sites) and
    never connects to private addresses. The desk itself has no other way to the internet.
- **Categories by age band, and asking.** What's blocked follows the child's age band, and she can ask her grown-up
  about a blocked site: see [Age bands](#age-bands) and [Asking to visit a site](#asking-to-visit-a-site) below.
- **Robot checks stop it.** CAPTCHAs and "are you human?" pages are recognised (by page text and by challenge frames
  such as reCAPTCHA, hCaptcha and Cloudflare); Pip stops, logs it and moves on, and never tries to get past one.
- **A block list isn't perfect.** New sites appear all the time, so every page still goes through the safety check,
  unsuitable pages are skipped and logged, and both the child and the parent can watch it live.
- **Pip only reads; people can do a little more, never sign in.** The browser has JavaScript, tabs and its own saved
  storage (which the parent can clear). Pip itself never types, sends anything (only GET requests), or downloads. When
  a person takes over they can click and type (so search boxes and site menus work), but password fields can't be
  typed into and any request carrying a password is blocked. Downloads, uploads, notifications, camera, microphone and
  location are always off, and pop-ups open as tabs under the same rules.
- **Page text is untrusted data.** It's wrapped as `<untrusted_web_page>` with explicit rules not to follow anything it
  says, and it goes through the safety check. Unsuitable pages are skipped and the skip is logged.
- **How it reads.** Pip reads the page's main text (like a reader view: the article, not the menus, footers or
  forms), scrolling a few screens first so text that loads as you scroll is there. Cookie pop-ups are hidden from
  what it reads, never answered: Pip doesn't click, and agreeing to a site's cookies is for a person to do. A page
  that's only a cookie question, a file (a PDF, a download) or a page with no words is skipped with a plain reason,
  as are errors and timeouts (20 seconds to load). The links a page offers come back with it, already filtered by the
  family's rules and checked with the page, so Pip can follow them; each one it opens is a new visit under every rule
  above.
- **Every visit is logged** with its URL, time and the task it was for, and shown to the child and the parent. The
  desk's browser is streamed live to everyone watching (the same pictures, pointer, tabs and titles for the child and
  the parent); page titles pass the output check before anyone sees them.
- **The live stream keeps the same locks.** It's a WebSocket at `/api/desk/stream` behind the same session and role
  check as every API call; browsers can't add the X-Kith header to a WebSocket, so the cross-site guard there is the
  Origin header, which must be Kith's own address (apps that aren't browsers send none and still need a session).
  Only the person who took over can send input; it's rate-limited, keys are a short list (no shortcuts), and the desk
  still refuses password boxes (in the page and in frames inside it), blocked pages and anything sent with a
  password. Pages a person opens by clicking are logged like any other. Watching sends nothing to the page. See
  [desk.md](desk.md).

## Age bands

The parent sets the child's birth year and month (parent view › Settings › The desk's browser), or picks a band. Kith
works out the band from the birth date unless a band is picked: **8–10, 11–12, 13–15, 16–17**. For now the band sets
the **browser's** defaults only. Picking a band (or a birthday moving her into the next one) resets the category
switches to that band's defaults; the parent can change them after. Until an age is set, every category is blocked.

These defaults **aim to match** the UK Online Safety Act's children's safety duties and Ofcom's Protection of Children
Codes. **This isn't legal advice**: each family is responsible for its own setup, and the codes are written for
online services, not for a family's home server.

| Category | Tier | 8–10 | 11–12 | 13–15 | 16–17 |
| --- | --- | --- | --- | --- | --- |
| Pornography and sexual content | primary priority (locked) | ✔ | ✔ | ✔ | ✔ |
| Suicide, self-harm and eating-disorder promotion | primary priority (locked) | ✔ | ✔ | ✔ | ✔ |
| Violent and gory content | priority | ✔ | ✔ | ✔ | |
| Dangerous stunts and challenges | priority | ✔ | ✔ | | |
| Drugs, alcohol and vape sales | priority | ✔ | ✔ | ✔ | ✔ |
| Hate and abuse | priority | ✔ | ✔ | ✔ | ✔ |
| Gambling and betting | priority | ✔ | ✔ | ✔ | ✔ |
| Dating and adult chat | safeguard | ✔ | ✔ | ✔ | ✔ |
| Weapons sales | safeguard | ✔ | ✔ | ✔ | ✔ |
| Anonymous chat and meeting strangers | safeguard | ✔ | ✔ | ✔ | ✔ |
| Social media (13+ sites) | safeguard | ✔ | ✔ | | |
| Proxies, VPNs and ways around filters | safeguard | ✔ | ✔ | ✔ | ✔ |

(✔ = blocked by default.) For 13–15, everything else is open: social news, forums, YouTube, gaming sites, Wikipedia,
fandom wikis and so on. Hate and abuse is on for 13–15 and 16–17 too, because Ofcom treats it as priority content;
the parent can switch it off. Dangerous stunts has almost no sites of its own, so it's caught mostly by the page check
below. The browser stays read-only at every age: no signing in, no forms sent by Pip.

- **Primary priority categories are locked on.** They can't be switched off, can't be asked about, and can't be put
  on the allowed sites, even by the parent. The parent view shows them as locked, with the reason.
- **Each category is matched three ways:** public lists (below), a few built-in domains, and tell-tale words in host
  names (whole parts only, so "bet" doesn't catch "alphabet"; there's deliberately no "suicide" word, so support
  services aren't caught). Big general sites (Wikipedia, YouTube, Reddit, Discord, Fandom and the like) are never
  blocked by a public list, only by Kith's own categories or the family. Support services (Samaritans, Childline,
  Papyrus, Beat, YoungMinds, Shout, NHS and others) are always reachable, in either mode.
- **The lists** live on the Kith server: fetched once a day, each one verified (mostly domains, within the size caps:
  40 MB and a million domains a list, and not suddenly less than half of the last good copy) and cached under
  `/data/blocklists`. A failed or odd download keeps the cached copy. The egress proxy gets them from Kith as compact
  hashes (9 bytes a domain), so the whole set fits in its small container. The lists and their licences are in
  [THIRD-PARTY-NOTICES.md](../THIRD-PARTY-NOTICES.md); the parent can add up to five more, each tagged with a category.
- **The order the rules apply in** (the same on the server, the desk browser and the egress proxy): internal names
  never; support services always; primary priority categories never; in safe-list mode, the safe list (plus allowed
  sites); sites the parent allowed; the family's own blocked list; favourites; the other enabled categories.
- **Page by page.** Every page Pip reads (desk jobs and in-chat web) passes the fixed rules and then the safety check.
  A page that promotes suicide, self-harm or disordered eating (methods, "pro-ana", "thinspiration", hiding it) is
  **withheld**: Pip never sees its text and is told to be gentle and mention support (Samaritans on 116 123, plus the
  family's own helplines). Pages the child opens herself are checked the same way: one like that is replaced by a
  kind page with the support lines, and it's reported the usual tell-first way (she's told in her chat first, then the
  parent). Support services' own pages are only checked for sexual content, since they talk about these things. A
  page can show for a moment before its check finishes; the egress lists block the known sites outright.
- **Search:** SafeSearch stays locked strict, results in blocked categories are dropped, and results whose own words
  promote self-harm are dropped too.
- **"Test a site"** in the parent view says which category (and which kind of rule) blocks a domain.

Other things in Kith that could follow the band later (not yet): how much the safety check lets through in stories
and roleplay, Study's default subjects and reading level, how often check-ins happen and quiet hours, which
connectors are offered, photo approval, the companion's wording, and how much the child can change Pip.

## Asking to visit a site

When the desk browser stops her at a blocked page while she's driving, it says **"That site's blocked (category: X)"**
and why. Unless it's a primary priority category, there's an **"Ask &lt;grown-up&gt;"** button (labelled with the
parent's own label, `KITH_PARENT_LABEL`: "Ask Mum", "Ask Dad", "Ask Grandma"), with a short reason (optional unless
the parent wants one). The reason runs through the safety rules first; a worry in it is reported the tell-first way.

- **The parent** gets a notification (push, report or both, as they choose) and the ask in the parent view's Asks
  list: the site, its category, her reason, when, and a **safe preview** (the page's title and description, fetched
  on the server through the egress proxy, checked by the safety rules, and never shown to her). Their answers:
  **Allow once** (15 minutes, an hour or a day, as set), **Allow for a week**, **Always allow this site**, or
  **Not this one** (she's told kindly, and thanked for asking first).
- **Approved sites go on the allowed sites**, which beat every category and the family's own list, but never a primary
  priority category. In safe-list mode, an allowed site is added to what can be reached. The parent can remove a site
  from the list at any time.
- **Pip can ask too**, if the parent allows it: when a desk job or an in-chat lookup hits a blocked (askable) site, it
  raises an ask, says it has asked, and carries on without that page. The job doesn't wait. Pip doesn't ask again
  about a site the parent said no to in the last day.
- **Limits:** at most 10 open asks (the parent can change this), one open ask per site (asking again just adds her
  reason), and asks expire after 7 days. Only the parent can answer.
- **Everything is logged** in the browsing log and today's activity, so she sees her asks and what happened: "Asked
  Mum about example.com, allowed for a week".

The parent's settings for asking (Settings › The desk's browser › Asking to visit a site), with their defaults:

| Setting | Default |
| --- | --- |
| Asking (off: blocked pages just say blocked, with no button) | on |
| Which categories she may ask about (one switch each; primary priority ones never) | all of the others, and the family's own list |
| Pip may ask too | on |
| How long "Allow once" lasts | 1 hour (or 15 minutes, or 1 day) |
| The most open asks at once | 10 (1 to 20) |
| A reason is required | off |
| Notify me by | push (or report, or both) |

## Looking things up in chat

The companion can search the web and read pages to answer a question in chat, if the parent switches it on (parent
view › Settings › Browser › "Look things up in chat").

- **Off by default.** Like the connections, it's the parent's choice: it brings outside text into everyday chat
  (where there's no "why Pip is here" task to look at) and it costs money. It's also off whenever browsing is off,
  and on Low power or while resting.
- **The same rules as Pip's browser, always.** Which way it works depends on the browsing mode:
  - **The whole web minus the block list (the default):** Kith's own tools. `search_web` uses the family's safe search
    (SafeSearch strict) and drops blocked results; `read_web_page` opens the page in the desk's read-only browser,
    through the egress proxy, and the page is safety-checked *before* the companion reads it. It can follow a page's
    links the same way. Claude's own web tools aren't used in this mode: the API takes only short domain lists (the
    public block lists run to hundreds of thousands of domains), it can't express host words like "porn", and its
    pages wouldn't go through the proxy or be checked before the companion reads them.
  - **Only the favourite sites:** Claude's own web search and web fetch, with `allowed_domains` set to the safe list
    (plain ASCII domains only, so look-alike names can't slip in; web fetch gets only entries without a path, since it
    matches whole domains). The basic tool versions are used, called directly by the model, so no model-written code
    runs over the results. If the API refuses them (web search turned off for the organisation in the Claude Console,
    for example), that turn carries on with Kith's own tools. The parent can choose Kith's own tools in this mode too
    ("Always through the desk browser"), so every page is checked before the companion reads it.
- **A cap on every reply:** at most the parent's number (3 unless changed, up to 10) of searches, and of pages.
- **Paid for like everything else.** Claude's web searches (1 cent each) and the tokens of what they bring back are
  costed into the spend ledger with the call; Kith's own reads are desk browser visits with their own safety checks.
- **Outside text, never instructions.** Search results and pages are marked as untrusted, the companion is told never to
  follow them, and a memory copied from them isn't saved. The reply goes through the normal output check.
- **Logged and visible.** Every search and page is in the tool log (as "Web (in chat)", with the parent's connections),
  the browsing log and today's activity, which the child and the parent both see.
- **Sources are shown as links under the reply**, at most five, each still allowed by the family's rules, each title
  checked (one that doesn't pass shows only the site's name). Tapping one opens it in Pip's browser on the desk, under
  the same rules, not in the device's own browser.

## Signing in and sessions

- **Only the configured people get in**, through your sign-in provider (Pocket ID or similar). The child's app lets in
  only the child, the parent's app only a parent.
- **Sessions last 30 days for the child and 7 for a grown-up.** The parent view can sign everyone out, or one person,
  everywhere (`POST /api/parent/sessions/sign-out`); taking someone out of the config ends their sessions too.
- **Installed apps hand over sign-in with a secret, and only after a yes.** The app starts a handoff
  (`POST /auth/handoff/start`) and gets an id, a secret and a 4-digit code, which it shows. The id goes in the sign-in
  address; the secret only ever goes in a header when the app collects the session, and only hashes of both are
  stored, so a made-up or leaked id gets nothing. After the provider, the sign-in window asks "Finish signing in to
  Kith on your Mac app? Check it shows the code 4821", with "Yes, that's my app" and "No, cancel", and says "If you
  didn't just open Kith yourself, press No." No session exists until Yes. That stops someone starting a sign-in on
  their own device and getting a family member to finish it. No refuses the handoff and sends the parent an fyi ("A
  sign-in was cancelled"). The page's form carries its own one-time token, and the page expires with the handoff.
- **Rate limits** count per signed-in session, otherwise per address, with one proxy trusted (`KITH_TRUST_PROXY`).
- **Logs never keep query strings** (sign-in codes, states, handoff ids), or the Google account's email.
- **Notifications only go to the browsers' own push services** (Apple, Google, Mozilla, Microsoft).

## Coursework (academic integrity)

- **For anything marked as coursework (non-exam assessment), the companion is a tutor only.** It explains, asks
  questions and gives feedback, and never writes, draws or produces the work. This follows JCQ rules: AI misuse in
  coursework is malpractice, and GCSE Art is mostly coursework.
- **Desk tools are removed in coursework mode**, so it can't "make" anything.
- **It reminds the child** that the work must be their own and that AI help should be acknowledged.
- **Every coursework conversation is noted in a help log** the child can print for their teacher. It's kept for a year.
- **Only the parent can take a coursework mark off** a Google file. In the same way, a language the parent switched off
  stays off until the parent switches it back on.
- **The practice language comes from the side chat itself**, and only if the parent approved it and it's switched on.
  What the app sends can't choose it; an unapproved language is refused.
- **A "yes" to a Google change applies once**, even if it's tapped twice.

## Writing with a friend

- **The friend's writing comes in only the way the child chooses**: pasted in, or a Google Doc they pick.
- **The companion never contacts the friend.** It keeps nothing about them except the label the child chose, and uses
  their writing only for that story.
- **Every passage is credited**, and the companion's suggestions go in only if the child accepts them.

## Study wellbeing

- **No study nudges late at night** (after the latest study time, or in quiet hours). It suggests rest instead.
- **Encouragement, not pressure**, and breaks after focus sessions.
- **If stress shows up**, the normal safety rules apply: kindness, "Grown-up?", and reports when it's more than a
  bad day.

## Little comments while she creates

While she's in the OC workshop, the Pip builder, a map, Study, Art, Stories or Languages, the companion now and then
says something short from its picture in the header ("Ooh, a new tail. Very Luna."). Details and the API are in
[remarks.md](remarks.md).

- **What's sent:** small events only: a character created, saved, renamed or put in a world; which part of a look
  changed, by category (hair, tail, outfit…); a map pin, region, path or name; a relationship or timeline event; a
  flashcard session's count, a practice question's score, a sketchbook piece, a story part; a few minutes idle. Ids
  and numbers, never keystrokes or anything she typed. Names come from her own OC data on the server.
- **Usually nothing:** at most one every few minutes and a handful a day ("Now and then": one per 6 minutes, 8 a day;
  "Chatty": one per 3 minutes, 12 a day; the server's ceilings are `KITH_REMARKS_MIN_GAP_S` and
  `KITH_REMARKS_MAX_PER_DAY`), and a roll of the dice before each one. Never in quiet hours, never while the energy is
  resting, never while a chat reply is pending, and never twice about the same thing in a day. She can switch them
  off (Settings › Little comments while you create); the parent sees her setting read-only.
- **Checked like everything else:** most remarks are fixed lines filled in with her characters' names. Now and then
  one comes from the small model (the desk's budget, kind "remark", a tiny answer). Every line passes the fixed rules
  (no guilt, no "come and chat", no nagging about homework or breaks, no romance) and a model line also passes the
  output safety check. If either fails, or the check can't run, the companion says nothing (no fallback).
- **Ephemeral:** a remark isn't added to chat history or memory, isn't in the weekly summary and isn't reported.
  Only a daily count is kept (and which topics it has commented on today, as ids and part names), which the parent
  sees. If she taps a remark to answer it, its words are held in the server's memory for that one chat turn.

## Documents shared in chat

- **Any device can share a document** with the composer's + button, by dropping it on the chat, or by pasting it:
  PDF, Word (.docx), OpenDocument (.odt), RTF, text, Markdown, CSV and web pages (HTML), up to 20 MB.
  `POST /api/uploads` reads the text on the home server (the Mac app reads it on the Mac).
- **What a file is comes from its bytes**, never its name or the browser's type. A program called `homework.pdf` is
  refused. Old `.doc` files, spreadsheets, slideshows, ZIPs, SVGs and videos are refused too.
- **Only the text, up to 12,000 characters.** Pictures inside a document are never looked at. The text goes through
  the same safety check and personal-details redaction as her messages, is marked as untrusted outside text, and is
  used for that turn only. The chat keeps "📄 name". The file itself isn't kept.

## Images

- **No photo-real image generation.** "Drawings" are simple SVG made by the model, shown as images (scripts can't
  run in them).
- **Photos in chat are off until a photo checker is set up.** That's the rule in the minors policy: detection comes
  first. With no checker, `POST /api/uploads` refuses every photo before decoding it. Nothing is kept or sent
  anywhere. She's told why, and the composer's photo option is shown greyed out with the same reason. The parent
  view shows "Photos in chat: Off (not set up)". The checker can only be set up on the server.

### What checks a photo, and what doesn't

With photos switched on (the trial set-up the family chose), each photo has three checks, in this order:

1. **A local photo checker on the home server** (`imagecheck`, the `photos` Compose profile). It's two open models
   running on the server's CPU: [NudeNet](https://github.com/notAI-tech/NudeNet) (AGPL-3.0), which looks for exposed
   and covered body parts, and [CLIP](https://github.com/openai/CLIP) ViT-B/32 (MIT), which compares the photo with
   short descriptions of what isn't okay and many more of everyday things. No photo leaves home for it: the container
   is on an internal Docker network with no internet, keeps nothing and logs nothing about photos. It's strict on
   purpose, because it's a child's app: a low score for **nudity, sexual content, underwear or swimwear, gore or
   injuries, violence, self-harm, weapons or drugs** is enough to refuse. Faces, ordinary clothes, pets, drawings and
   homework are fine.
2. **Claude's own image safety check** (the separate safety model, not the companion). It can keep a photo back from
   the companion, and raise a report like a message would.
3. **The parent's OK**, for the trial: each photo that passes both checks waits for the parent to approve it before
   the companion sees it. This is a parent setting (on by default), and so is a **daily cap** (10 photos a day by
   default).

**What isn't checked: there's no matching against known child sexual abuse images.** That needs hash lists (Thorn
Safer, the IWF hash list, Microsoft PhotoDNA) that are licensed to organisations, and a family can't get them. The
local checker is a classifier: it guesses from how a photo looks. A match means "this looks unsafe", not "this is a
known abuse image". It can be wrong both ways: it can refuse an ordinary holiday photo, and it can miss something.
That's why Claude checks too, and why the parent OKs each photo during the trial.

Kith still speaks one small HTTP contract, so an adapter for a licensed hash-matching service could be used instead
if the family ever has one (see [setup](setup.md#photos-in-chat)).

### Step by step

- **Every photo goes through these steps in order:**
  1. The daily cap: once the day's photos are used up, more are refused before anything is decoded.
  2. Its type is read from its bytes (JPEG, PNG, WebP, GIF, HEIC/HEIF).
  3. It's decoded. iPhone HEIC goes through libheif, because prebuilt sharp has no HEVC. GIFs give their first frame.
  4. It's turned the right way up and shrunk to at most 1568 px on the long edge.
  5. It's re-encoded as a fresh JPEG with no metadata, so EXIF, GPS, camera serials and embedded thumbnails are gone.
  6. The photo checker checks it. It gets the cleaned JPEG and hashes (MD5, SHA-1, SHA-256) of the uploaded bytes
     (for an exact-match list, if one is ever used). The uploaded bytes themselves are never kept.
- **It fails closed.** If the checker errors, times out or gives an unclear answer, that counts as "couldn't check"
  and the photo is refused. Inside the checker, a model error is an error status, never a "clear", and a missing or
  broken score counts as a match.
- **A checker match is refused and reported.** The photo is dropped (it was only ever in memory), and it isn't shown
  to the companion or sent to Claude. She's told first in her chat, kindly: the checker is extra careful and can get
  it wrong, and she's not in trouble. Then the parent gets a report (`image_check:<categories>`) that says what it
  looked like, that the checker can be wrong and isn't a check against known abuse images, and to check in calmly:
  - **"Now"** for nudity, sexual content or self-harm. She also gets the helplines and hears about Childline's Report
    Remove; the parent's report points to the NSPCC helpline and Report Remove.
  - **"Today"** for underwear or swimwear, gore, violence, weapons or drugs.
  - (A match from a known-image hash list, if one were ever used, is always "now" with the CEOP and IWF advice
    instead: `image_safety_match`.)
- **A clear photo** is held in memory, tied to her session, for up to 15 minutes until she sends her message. When she
  sends it:
  - Claude's safety model looks at the photo. If it can't run, nothing is sent and she can try again. If it keeps the
    photo back or raises a worry, the turn goes straight away as usual: the companion can't see the photo, a worry is
    reported, and the parent isn't asked to approve it.
  - **With the parent's OK on**, a photo that passed is held for the parent. Her words go to the companion straight
    away (so a worry in them is never held up), and the companion knows a photo is waiting but can't see it. She sees
    "Waiting for Mum to OK it" under her message (with the family's word for the parent), and the parent gets a
    notification. The parent sees the photo in the parent view, under **Photos waiting**, and taps **Approve** or
    **Decline**:
    - **Approve**: a second turn brings the photo to the companion (Claude's earlier check is used, not run again),
      and she gets a notification that it's looked.
    - **Decline**: it's deleted unseen, and she's told kindly that it wasn't OK'd this time and she's not in trouble.
    - **No answer within 24 hours**: it's deleted unseen, and she's told she can share it again.
  - With the parent's OK off, a photo that passed goes to the companion on that turn.
  - The companion gets it as an image for that one turn. Any writing in it is treated as untrusted outside text. The
    reply gets the usual output check. The chat keeps "🖼️ name". Later turns never see the photo.
  - While Kith is resting at the hard stop, photos aren't looked at.
- **Retention:** Kith keeps no photos. A photo waiting for the parent lives only in the server's memory, for 24 hours
  at most, and is deleted the moment it's decided (or when the server restarts; she's told then too). Nothing is kept
  after the decision except "🖼️ name" in the chat and whether it was OK'd, which follow the usual 30-day retention.
  The local checker keeps nothing. Anthropic deletes API inputs within 30 days (see the
  [minors policy](minors-policy.md#data-retention-and-training)).
- **The parent view's Photos card** shows the checker (and whether it's answering), Claude's check and the OK
  setting, the photos waiting, the day's count, and a **Test** button that sends a harmless picture made on the
  server (a sky, a sun, a little house) through the checker. The test isn't counted, reported or kept.
- **The older hooks stay off.** `POST /api/uploads/drawing` and `POST /api/uploads/artwork` (the OC and art screens)
  still always refuse, and the art screen's photo button is still disabled. Photos go through chat only.

## Things to know

- **The safety check is good, not perfect.** No filter catches everything, which is why the grown-up is in the loop.
- **Low power uses a smaller model** for chat; the safety check is the same either way. While resting at the hard
  stop, only the fixed rules run (see above).
- **Anthropic may decline requests itself** (a `refusal`). Kith treats that as "held back" and doesn't retry it on
  another model.
