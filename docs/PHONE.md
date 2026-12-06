# Shellby on your phone

Your conversations, on your phone, live: what he's doing, what he's waiting on you for, and what's ready to review. Answer Allow or Deny from the sofa, start a task from the bus, read a turn's diff and bring it home. Your PC serves the app itself over your own [Tailscale](https://tailscale.com) network, so there's no account of ours and no server in the middle. Back to [Out in the world](CONNECTIONS.md).

It's off until you turn it on, in **Settings → Alerts → On your phone**.

<p align="center">
<img src="img/screenshot-phone-beach.png" width="200" alt="The beach on a phone: Shellby at the top saying 'can I?', the 5-hour window at 42%, a permission card asking to run npm test with Deny and Allow, and a conversation ready to review with +18 −3">
<img src="img/screenshot-phone-ask.png" width="200" alt="A conversation started from the phone: the task, Claude's reply as it goes, two tool rows, and the permission card for npm test at the bottom">
<img src="img/screenshot-phone-review.png" width="200" alt="A finished conversation: Claude's summary, Changed 2 files +18 −3 with See the changes, and Changes, Undo turn and Bring it home buttons at the bottom">
<img src="img/screenshot-phone-diff.png" width="200" alt="A turn's diff on a phone: each file's changes with line numbers, wrapped to fit">
</p>

## What you need

- **Tailscale on this PC and on your phone**, signed in to the same account. It's free for personal use.
- **HTTPS certificates turned on for your tailnet**: Tailscale's admin console → **DNS** → **HTTPS Certificates** → Enable. Your phone needs a real certificate to install the app and get notifications. Settings has a button that opens the page.
- iPhone and iPad: **iOS 16.4 or newer** for notifications. Android: Chrome, or any browser that installs web apps.

## Setting it up

Settings walks you through it a step at a time, ticking each one off as it works.

1. **Turn it on.** Press **Put Shellby on my phone**. A confirmation window says what a paired phone can do and who it's for (your Tailscale login), and nothing happens until you say yes. Shellby then asks Tailscale to serve it on your tailnet at `https://<this-pc>.<your-tailnet>.ts.net`.
2. **Open it on your phone.** Scan the QR code Settings shows, or type the address. Open it in **Safari** on an iPhone (Chrome on Android).
3. **Add it to your Home Screen.** Share → **Add to Home Screen**, then open **Shellby** from the Home Screen. On an iPhone this matters: an app on the Home Screen keeps its own storage and is the only kind that gets notifications, so pair it there, not in Safari.
4. **Pair.** Press **Pair a phone** in Settings and type the eight-character code it shows into the app. A code lasts five minutes, takes five tries and works once.
5. **Notifications (optional).** The app asks once you've paired. You can turn them on or off later on its **Phone** screen, and choose which ones on the PC, beside the pairing code.

## What it does

**The beach** is everything at a glance, in the same order as the desk's tabs: what's waiting on you first, then what's ready to review, then what's finished, working and quiet. A working conversation says the step he's on ("Running a command", "Editing", or the item on his to-do list), how long the turn has run and what it has spent. Shellby himself sits at the top, the real crab in the skin you chose, doing what he's doing on your desktop, with your 5-hour usage window under him. When Health is on at your PC, a line under that says how the PC itself is doing: the CPU's and graphics card's load and heat, memory, and the battery, with Health's own warning when something runs hot. Worth a look before you send something heavy off from the sofa.

**A permission prompt** shows as a card with the plain sentence, the command (or the edit, line by line), and any warning the desk card would show. However long the command, the edit or the file being written, all of it is there, in a box you scroll, so **Allow** and **Deny** answer it straight from the beach, and when the desk card offers **Allow all edits** or **Always allow**, so does the phone. Some prompts come with a warning first, because the card can't show everything they do:

- running a file Claude wrote this session (the card shows the command, not what's in the file), or changing Claude Code's own setup
- one the app can't show whole: a tool with no command or edit to show and a long description, or a command over 200,000 characters

Those say why at the top of the card (*"It changes your hooks."*), and **Allow** and **Deny** still answer them from the phone, so nothing waits until you're back. They're allowed once only: no **Always allow**, and the notification's own buttons open the app instead of answering.

**Swipe to answer.** A plain prompt answers with a swipe too: right to **Allow**, left to **Deny**, once the card is a third of the way across ("Let go to allow" says when). The buttons stay. A prompt with a warning or a Heads up, a question, a plan, one for the desk and one from another PC need a tap, and a read-only phone can't swipe. A swipe from the very left edge of the screen is left to your phone's own Back.

**Allow all at once.** When two or more prompts on this PC ask to do exactly the same thing (the same tool with the same command or edit, word for word, in the same folder or copy, from the same helper), a row above their cards offers **Allow all 3** and **Deny all 3**. Your PC checks each prompt again before answering it. A prompt with a warning or a Heads up, a question or a plan is never part of one, and one that was answered meanwhile is skipped.

**Questions and plans** open in a sheet. A question shows its options as buttons, with a box for your own answer, and **Skip** lets him carry on with his best judgement. A plan shows in full, and **Approve** stays shut until you've scrolled to the end. **Keep planning** sends your notes back with it.

**A conversation** opens live: Claude's reply as he writes it, each tool he runs, his helpers in their own lanes, the to-do list, and what each turn cost. Pictures show too: the ones you attached, above your message, and the screenshots he reads, under the step that read them. Tap one to see it at full width. **Keep awake** keeps the screen on while a conversation is open, until you turn it off (on phones that let a web app do that). **Stop** ends a turn. When a turn changed files, **See the changes** shows the diff file by file, wrapped to fit. Tap a line in it to say something about that line ("rename this", "why is this here?"): it goes as a reply that names the file and the line. **Undo turn** and **Bring it home** do what they do at the desk, with the same checks gate and a confirmation on the phone first.

**How full he is.** Under the title, a bar shows how much of his context the conversation has used, as the desk's meter reads it: amber once it's filling, coral when it's crowded. Then **Compact** sends `/compact` for you, following the reply's rules. Under a long reply, **Short version** asks him to say it again in three or four sentences.

**Its checks** sit under the title: passed, failed or running, as the desk last ran them, with **Run again** to run them now on the conversation's last change (after a Fix it, say). A failed one shows the tail of what each command said, and **Fix it** sends that back to Claude as a reply, in the mode you pick. It follows the reply's rules: not while he's working, not while a prompt is waiting, and not for a conversation that's gone to a terminal.

**See everything** is on a conversation in its own copy: the whole branch against the commit it started from, which is exactly what Bring it home would bring, uncommitted work included. It's the same viewer as See the changes, file by file, and no bigger than a phone can read. **Commits** beside it lists each commit on the branch since it started, newest first (the last hundred); open one for its diff, file by file. Only what's committed: See everything has the rest.

**Read aloud**, on a conversation, reads his last reply out and every reply after it while a conversation is open, until you turn it off. Code is skipped ("some code"), and links are just "a link". Handy on a walk.

**Try it again or branch from here.** Tap one of your own messages for **Try it again**, which sends it again in a new conversation with the files as they were before it, or **Branch from after it**, which picks up once he'd answered it, for taking things another way. The conversation you started from stays as it is, as with Try again from here and Branch from here at the desk.

**Search**, on the beach, looks through every conversation in History across every project: titles, what you asked for first and what Claude said he'd done, ranked as the desk's own search ranks. **History** beside it lists one project's conversations (or all of them) by day, newest first, thirty at a time. Tapping a closed conversation shows it read-only, with **Open it again** to carry on (as **More → History** does); an open one opens live.

**Pages**, the tab after the Beach, are your [pages](PAGES.md#on-your-phone): the small apps Claude builds for you. One made for a phone opens full screen with its data live from the PC, and every call it makes is checked on the PC. One built for the desk says so, with **Change with Claude** to make it fit. Pinned pages are a row on the Beach, and when the PC is asleep a page shows how it last looked, dated and read-only.

**Pull the beach down** from the top and let go to reconnect to your PC there and then: it says "Updated 09:12" once it has, or that it couldn't reach your PC yet (it keeps trying by itself either way).

**Light or dark** follows your phone's own setting, and **the text follows your phone's text size** (Dynamic Type on an iPhone). On Android, an answer that reached your PC gives a short buzz and one that didn't buzzes three times; nothing buzzes in quiet hours.

**While you were away.** Open the app after ten minutes or more and a card at the top of the beach says what happened meanwhile: "2 finished, 1 hit a problem, 1 waiting on you, 4% of your window spent", with a tap to each. It's worked out from the time the phone last looked, which it keeps to itself, and it goes when you dismiss it.

**New task** starts one in any project Shellby knows: the folder you're working in, the ones open in a conversation, and every one he's seen you work in. Long-press the app's icon on Android for **New task**, **Queue** and **Notes** straight away. Tasks from the app follow much the same rules as [phone tasks over Telegram or ntfy](CONNECTIONS.md#-your-phone), with more room, since the app is paired to this PC:

- They run in the mode you pick (Ask first unless you change it: Smart, Auto-edit, Plan only or Autonomous), in their own copy when the folder is a git repository.
- They start on the model you pick, or the one your PC uses. A conversation keeps its model once it has started, as at the desk.
- With a local model set up (Settings → Claude → Local model), the Model list has an **On your PC (free)** group: the same models as the desk's model chip. A task on one starts now, even at your limit, since it spends nothing of your plan.
- At most 30 start an hour and 10 at once. At your usage limit, or past what the spending guard keeps for you, a task waits for the reset and says when it'll start.
- `!` commands and settings never come from the phone. A new task can't start with a `/` command, and a reply can run only `/compact`, `/context` or `/goal`; the rest stay at the desk.
- You can reply to any conversation, in the mode you pick under the reply box. The conversation keeps that mode until you change it at the desk.
- **Speak** fills the box using your phone's own dictation, **Picture** adds up to four photos, and **Paste** brings in what you copied, text and pictures (the iPhone's way in, since its web apps can't be shared into; the phone asks the first time). They're shrunk to a JPEG on the phone first and kept on the PC like a pasted picture.
- **When**: Now, **After the reset** (your 5-hour window's) or **Tonight** (1am). A task for later goes in the Queue, as one queued on the Routines page does, and keeps its mode and model. Pictures only go with a task that starts now.
- **Saved** tasks sit above the box: **Save this** keeps what you've typed as a chip ("Run the tests and fix what fails"), a tap on one fills the box, and **Edit** lets you take them away. They're kept on this phone, twelve at most.

**Queue** is what's waiting for the usage reset or for tonight, with **Take it out** for each one, and for a task that hasn't started yet, arrows to move it earlier or later (they go in order) and, for one the phone queued itself, **Edit** to reword it, under your 5-hour and weekly windows, your pace, and what the spending guard keeps back.

**Share into Shellby.** On Android, share a screenshot, a link or some text from any app to **Shellby**: it opens New task with it, pictures and all, to send him off with, or **Keep it as a note** for later. Nothing goes to your PC until you press one.

**More** has Guard my focus (15, 25 or 50 minutes), **Routines** (Run now, and on or off; workflows that need no inputs run too), **Notes** for each project (**Start it** turns a note into a new task, in its project), **Look over my changes**, **Trophies** (his level, streak, today's bounties and recent XP) and the **Wardrobe**. Tap him on the beach for a pat. A finished conversation has **Share**, which sends a picture of him and what landed through your phone's share sheet.

**Look over my changes** is the desk's shield: he reads what's uncommitted and unpushed in a project for security problems and reports, changing nothing. It runs in Ask first whatever mode you're in, and counts as a phone task. A conversation's **Options** has it too, for that conversation's own folder (its copy's branch, when it has one).

**Phone** has notifications, **Quiet hours**, what this phone can do, and **Forget this phone**.

### Several phones, each with its own rights

Every paired phone gets a level in Settings → Alerts → On your phone, beside its **Forget** button:

- **Full** is everything above. It's what a phone has when you pair it, and what every phone paired before this had.
- **Read only** sees everything (the beach, every conversation as it happens, what changed, the queue, routines, notes, trophies) and changes nothing: it can't answer a prompt, start a task, reply, stop a turn, undo one, run checks, try a message again or branch from it, change the queue, bring a copy home, push, run a routine or a look-over, change your focus or dress him up. Its notifications come without Allow and Deny. It can still turn its own notifications on or off, and forget itself.

The level is checked on your PC for every call, not just hidden on the phone, so a tablet on the kitchen counter can watch without being able to say yes. Changing it takes effect at once, on a phone that's open too.

### Quiet hours

On the phone's **Phone** screen, or in Settings → Alerts → On your phone: on or off, and from when to when, in your PC's own time (22:00 to 07:00 crosses midnight as you'd expect). During quiet hours nothing buzzes: a permission prompt still arrives, quietly, so the app icon's badge counts it and the card is a tap away in the morning; a finished task, the usage limit and the rest aren't sent at all, as when he's guarding your focus. One schedule covers every phone paired with that PC.

### What you can allow

Settings → Alerts → On your phone has three more things a paired phone may do, each off until you turn it on:

- **Read a conversation's files**, read-only. `.git`, `node_modules`, `.env` files, keys and other likely secrets are never shown, and nothing outside the conversation's folder is.
- **Push after bringing a copy home**, with the secret scan and the question about other people's commits on your PC first.
- **Allow and Deny on Android notifications.** Off at first because Android can let a notification's buttons work while the phone is locked, so anyone holding it could say yes.

There's also a quiet **"working on it"** notification for tasks the phone started, which the "done" replaces. iPhones show it like any other notification; on Android it sits silently.

**On a tablet or a computer's browser** the beach stays on the left and the conversation you pick opens beside it. With other PCs in the [hub](HUB.md), they sit beside this one at the top; tap one to open that PC's own Shellby.

<img src="img/screenshot-phone-wide.png" alt="Shellby on your phone in a laptop's browser: DESK-PC, LAPTOP and MEDIA-PC along the top, the beach on the left with a permission card to Allow or Deny, and a finished conversation on the right with Changed 2 files, Undo turn and Bring it home">

**With a screen reader**, a new prompt and a conversation that just finished are read out as they happen.

**When the PC sleeps** the app keeps what it last knew, says how old it is ("This is how things were at 09:12"), and comes back by itself the moment the PC answers. You can still write: a new task, a reply or a word on a line waits on the phone, in a **waiting to send** card on the beach with **Don't send** for each, and goes in order the moment the PC answers. Each one carries a key, so one that reached the PC just as the connection dropped is never done twice. Pictures need the PC there to take them.

### Your other PCs

If this PC is the hub for your others (Your PCs), turn on **See and answer what's waiting on your other PCs** in Settings → Alerts → On your phone. The beach then shows what's waiting on each of them under its name, with the same Allow, Deny, questions and plans as this PC's own, and lists your other PCs below your conversations. Answers go through this PC to that one and follow that PC's own rules; See the conversation and each PC's row open that PC's own page, which you pair with separately. A read-only phone sees them and can't answer.

## Notifications

Notifications come from your PC, encrypted, through your phone's own push service (Apple's, Google's, Mozilla's or Microsoft's, whichever your browser uses). Only your phone can read them. They follow the same rules as the other phone notifications:

- **The events you pick:** he needs permission, a task finished, the usage limit, a queued task, a red build and the rest.
- **Guard my focus** holds them back, unless you say otherwise. **Quiet hours** hold them back overnight, except a permission prompt, which comes quietly.
- **A four-second task doesn't buzz you.** A task the phone started always says when it's done.

**He looks stuck** (off until you tick it) comes once a turn when a conversation runs the same command on the same thing six times, or has been busy fifteen minutes with nothing new, no command still running and no prompt waiting on you. **Continue on phone**, in a conversation tab's right-click menu at the desk, sends a notification to every phone with full rights and notifications on; tap it and you carry on there.

Tap one and the app opens on that conversation. On Android, once you allow it (below), **"He needs you"** has **Allow** and **Deny** on it, which answer without opening the app, for the prompts the beach could answer with those two buttons (not a question, a plan, one for the desk, or a command too long to read in a notification, which a tap opens in the app instead) and only on a phone with full rights. If the answer doesn't go, a notification says why, and a tap on it opens the prompt. On an iPhone there are no buttons on a web app's notification, so a tap on **"He needs you"** opens straight onto that one prompt instead: the plain sentence, the command or the edit, and big **Allow** and **Deny** (and **Always allow** when the desk would offer it). Answer it and you're back on the beach. If it was answered at the desk meanwhile, or is one that waits for the desk, the screen says so. The app icon's badge counts the prompts waiting.

## Security, in short

This is the one feature that lets another device drive Claude Code on your PC, so it stacks the checks:

- **Shellby listens on `127.0.0.1:47916` only.** Nothing on your Wi-Fi can reach it. Only Tailscale's `serve` can, and only for devices on your tailnet.
- **Only your Tailscale login gets in.** Tailscale tells Shellby who each request is from, and anyone else on a shared tailnet is turned away. **Funnel** (which puts an address on the open internet) is never turned on, and if it's ever on for this address, Shellby stops serving.
- **Each phone needs a code from your PC's screen** to pair, and keeps a token only it has. Shellby keeps a hash of it, never the token, and **Forget** in Settings ends that phone's access at once.
- **The phone's rules:** Allow, Deny and the desk's always-allow, the mode you pick, limits on how many, and what the card can't show in full is allowed once, with a warning, never always.
- **Each phone's rights** are checked on your PC on every call: a read-only phone is refused anything but looking, its own notifications and forgetting itself, whatever its app asks for.

The details are in [SECURITY.md](../SECURITY.md#shellby-on-your-phone).

## When it doesn't work

| What you see | What to do |
|---|---|
| **Tailscale isn't on this PC yet** | Install it from [tailscale.com](https://tailscale.com/download/windows) and sign in. |
| **Turn on HTTPS certificates** | Tailscale's admin console → **DNS** → **HTTPS Certificates**. Settings' button opens the page. |
| **Tailscale didn't put Shellby on your tailnet: Serve is not enabled** | Your tailnet needs Serve allowed once. Press **Turn on Serve** in Settings, which opens the page Tailscale names. |
| **Tailscale Funnel is on for this address** | Turn Funnel off (`tailscale funnel reset`, or in the admin console), then turn Shellby on your phone on again. |
| The phone says **Couldn't reach your PC** | The PC may be asleep, or Tailscale off on one of them. The app reconnects by itself. |
| **That code has run out** | Press **Pair a phone** again for a fresh one. |
| No notifications on an iPhone | Open Shellby from the Home Screen (not Safari), then **Phone → Turn them on**. Check Settings → Notifications → Shellby on the iPhone too. |
| **This phone isn't paired any more** | It was forgotten on the PC, or Shellby on your phone was turned off and on with another Tailscale account. Pair it again. |
