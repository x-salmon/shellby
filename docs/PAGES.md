# Pages

A page is a small app that lives in Shellby: a print queue, a reading list, a
board your helper crabs post to. You describe it, Claude builds it, and it stays
on the **Pages** screen (Ctrl+9) with data of its own that you, the page and
your agents can all read and add to.

## Making one

There are three ways, and two of them need no building:

- **Make one now.** **New page** (and the card on an empty shelf) has a button
  for each kind Shellby has ready: **Checklist**, **Table**, **Board**, **Log**
  and **Notes**. The page is made and opens at once, already on your shelf, and
  any conversation can write to it.
- **Keep a reply.** A reply in a chat with a table, a checklist or a structured
  write-up has **Keep as a page** under it. A table becomes a Table page, task
  items a Checklist, anything else a Notes page, named from its first heading.
  It opens beside the chat, and asking Claude to keep it up to date works.
- **Have Claude build one**, for anything those don't fit.

**New page** on the Pages screen asks what it's for, or offers a starter.
**Build it** starts a conversation that knows how pages work. Claude makes the
page with `create_page`, and it opens as a draft beside the chat, reloading
each time Claude changes it. A draft isn't on your shelf, and agents can't
write to it, until you press **Save to my pages**.

To change a page later, press **Change with Claude** in its header. **Point at
it** lets you click part of the page first, so Claude knows which part you
mean.

## Shellby's own pages

Three pages come with Shellby and fill themselves, marked **Shellby's** on the
shelf:

| Page | What lands on it |
|---|---|
| **Findings** | What each helper crab found when it finished |
| **Routine runs** | What each routine said when it finished, or why it failed |
| **Decisions** | Each plan you approved, with the project it was for |

Each is a Log: newest first, with filters, search and **Clear all**. You can
turn one off in its **Settings**, and it stays off through updates, but you
can't delete it.

## What's new

The shelf puts pinned pages first, then the ones something else wrote to most
recently. A tile says **N new** when an agent, a routine, a terminal or Shellby
wrote to it since you last opened it, and who wrote last. Opening the page clears
it.

## Agents and your pages

Shellby's conversations, routines and helpers, and Claude Code in a terminal or
editor (through the Shellby plugin), have five tools:

| Tool | What it does |
|---|---|
| `list_pages` | Your pages, with their data keys and when each last changed |
| `read_page` | A page's data and its data shape, and whether a missing key was removed or never written |
| `write_page` | Changes keys, appends to a list without overwriting anyone, or edits the list items that match some fields |
| `create_page` | A new page, with its data shape and starting data if it has them: a draft beside the chat, or switched off until you add it when it comes from a routine or a terminal |
| `update_page` | New files for a page, with why, for its History |

Each page's **Settings** say who may write: any conversation, only Shellby's
own, or nobody. Its **Activity** shows the last 200 writes and who made each
one. The last 20 have **Undo** while nothing has written the same keys since;
an undo is a write of its own, so it shows on your other PCs too. It puts
back the whole key, so an item another PC added to that list since, and
hasn't synced yet, can be lost.

### Its data shape

A page can say what its data holds, in `page.json`'s `data`:

```json
"data": {
  "queue": { "type": "list", "item": { "file": "string", "eta_min": "number" }, "about": "What prints next" },
  "paused": "boolean"
}
```

Types are `string`, `number`, `boolean`, `list`, `object` and `any`. Agents
see the shape in `read_page`, and a write that doesn't fit, from anyone, is
turned away with what was wrong. A key with no shape takes anything, and fields
a shape doesn't name, or leaves out, are fine. Data that arrives from another
PC isn't checked again: it was checked where it was written.

### The kit

Every page can load `kit.css` and `kit.js` beside `shellby.js`. They draw the
five ready-made views (checklist, table, board, log, notes) over one data key,
in Shellby's look, following the theme, redrawing when anyone writes and
marking what just arrived. `<body data-kit="checklist">` is enough on its own;
`kit.mount(el, kind, config)` puts one inside a page of your own, and `kit.md`
renders Markdown safely. Claude uses it by default when a page fits one of them.

## What a page can do

Every page keeps its own data. Anything more it has to ask for, and you see it
in plain words before it first runs, with **Let it** and **Not now**:

- **Read** your usage, conversations, projects, PC health, routines or git state.
- **Ask Claude** something. You see the request on a card and press Ask Claude
  yourself. It never runs in Autonomous.
- **Notify** you, at most once a minute.
- **Fetch** from the web addresses it names: `https` only, through Shellby, never
  this PC or your local network.

A newer version that asks for more waits for your OK and keeps running with
what it had until then. **Settings › Claude › Pages** lists everything every
page can do, and has **Turn every page off**.

## The sandbox

A page is code a model wrote, so it runs in a sandboxed frame with no way out
but a message channel to Shellby:

- It has no network of its own and can't reach Shellby's window, your files,
  other pages or your cookies.
- WebRTC is taken away.
- Every call it makes is checked by Shellby against what you agreed to.

The full picture is the "Page → Shellby" row in
[THREAT-MODEL.md](THREAT-MODEL.md).

## On your phone

With [Shellby on your phone](PHONE.md) set up, the app has a **Pages** tab,
after the Beach. It's the same shelf as the desk's, in the same order, pinned
pages first, and your pinned pages are a row on the Beach too.

- **A page made for a phone opens full screen**, in the same sandbox as at the
  desk. Its data is live from your PC: a write at the desk or from an agent
  shows on the phone straight away. Every call it makes goes back to your PC
  and is checked there, so a page can't do more from the sofa than at the desk.
  Ask Claude to "make it fit a phone" and Claude marks it `"phone": true`.
- **A page built for the desk** shows on the shelf greyed, with **Change with
  Claude** to make it fit a phone. That starts as a task on your PC, in Ask
  first.
- **When a page asks Claude something**, the phone shows its own task sheet
  with the question in full. You pick Ask first or Plan only, and it counts as
  one of the phone's tasks for the hour. A page never starts anything itself.
- **A page's notifications** reach the phone too, named after the page, at
  most one a minute.
- **When your PC is asleep**, a page you've opened on the phone shows how it
  last looked, dated and read-only. Nothing runs from that copy.
- **A read-only phone** can open pages and read their data, and nothing else.
- **A page that reads from your PC** (your usage, git, your conversations)
  opens at the desk only, for now. On a phone, one of the sandbox's layers is
  missing until it's been checked on real phones, and these pages have the
  most worth keeping in.

## On your other PCs

With **Sync between PCs** on (Settings › Accounts › GitHub), your pages follow
you through the same private gist, in a file of their own. **Settings › Claude ›
Pages › On your other PCs** has its own switch, so your crab's progress can sync
while pages stay home, and shows how much of the 2 MB your pages share is used,
when they last synced, and which pages travel.

- **A page that arrives is switched off**, with its access not agreed, even if
  you wrote it yourself yesterday on your laptop: it's code from a file on the
  internet. The Pages screen says "2 pages came from your laptop" with **Look at
  them**. Looking shows what it is, where it came from and what it asks for,
  with its miniature behind glass (a picture, not the code). **Turn it on** is
  the same agreement as Let it; **Not on this PC** leaves this PC's copy off and
  quiet until the page next changes elsewhere.
- **A page that changed on another PC keeps running the version you agreed to
  here.** The new one waits on its tile ("New version from your laptop") until
  you look, so a Change with Claude on the laptop never switches the desk's page
  off. It's in History either way.
- **Each page follows whichever PC changed it last.** History doesn't travel:
  when a page was changed on two PCs, the later save wins, and the PC whose
  version lost keeps it as a version in History ("Kept from this PC"), one press
  from coming back.
- **Data merges key by key.** Each key follows the PC that wrote it last, a
  removed key stays removed, and a list both PCs appended to keeps both PCs'
  items. Data that arrives shows in the page at once, exactly like an agent's
  write: the header's dot pulses and a strip says "2 added to rows from your
  laptop".
- **Where it goes**, in a page's menu: the page **Everywhere** or **This PC
  only**, and its data **Goes with it** or **Stays on this PC** (a dependency
  radar can go everywhere while what it found about this PC's projects stays).
- **The budget** is 2 MB across all your pages, spent in the order you last
  opened them. A page that doesn't fit stays on its PC and its page says so,
  with the bar; every other page still goes. Change with Claude is right there
  to make it smaller.
- **Deleting a page deletes it on your other PCs too**, the way a routine
  deleted on one PC goes on the others; the confirmation says so. There it
  moves to the `.trash` folder in the pages folder, a few at a time, and the
  sync says so, so you can get one back.

Every arriving page is checked again by the same rules as a new one, and
nothing from the gist runs before you've said so on this PC.

## Limits

A page has at most:

- 20 files, 512 KB together
- 1 MB of data in 200 keys
- its last 20 versions kept
- 20 fetches a minute

Shellby keeps 100 pages and 20 drafts, and 2 MB of pages travel between PCs.

## Where they live

Pages live in `%APPDATA%\Shellby\pages\<id>\`:

- `v\<n>\`: each version's files.
- `data.json`: the page's data, who wrote each key, and which keys were removed.
- `activity.json`: who wrote what.
- `state.json`: on or off, what you agreed to, pinned, and how it syncs (where it
  goes, a version waiting from another PC).
