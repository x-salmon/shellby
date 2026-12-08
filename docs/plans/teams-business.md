# Shellby for teams and business

A paid **Shellby for Business** subscription for companies whose developers use
Shellby at work, plus what a team lead and an IT department need before they
will allow it: shared setup across the team, policy they control, installs they
can push out, and a person who answers when it breaks.

Why: this is the biggest money Shellby can make, and the most work. One company
buying 20 seats brings in more than hundreds of tips. It's also the only market
where the things Shellby already has (signing, the threat model, team packs,
the confirmation windows) count as selling points rather than chores.

This file is the plan. Each phase gets its own contract file in `docs/plans/`
when it starts.

## What we're actually selling

Shellby is GPL-3.0. Anyone, a company included, may already use it, change it
and pass it on for free. We can't sell "the right to use it at work", and
locking features behind a key wouldn't hold anyway: a fork could take the lock
out. So the subscription sells what the code can't give you:

1. **An invoice and a contract.** Most companies can't run software nobody is
   accountable for, and buying it on a card someone expenses doesn't fly.
   A seat comes with a quote, an invoice, a purchase order if they need one, and
   terms they can send to their legal team.
2. **Support with a name on it.** Email that gets an answer within a stated
   time, a private place to report problems, and a heads-up before a release
   that changes something they rely on.
3. **Policy and deployment that are tested.** The features in phases 1 to 3 are
   in the free app too (GPL means they have to be), but a paying customer gets
   them supported, and gets a say in what's next.
4. **The name.** [TRADEMARK.md](../../TRADEMARK.md) keeps "Shellby" and the
   crab. A company that wants the official build with the verified publisher on
   it, not a fork, gets that from us.

The licence runs on trust: no key, no seat count, no check that phones home.
Every feature works without paying. That's the deal Sublime Text and many
GPL tools have run for years, and it's the only one that fits a GPL app.
(Obsidian's paid commercial licence went optional in 2025 for the same reason:
companies paid for the invoice, not for an unlock.)

[CONTRIBUTING.md](../../CONTRIBUTING.md) point 3 already lets x-salmon license
contributions under other terms, so a **commercial licence** for a company that
won't take GPL code at all (some legal teams refuse it) is possible too. That's
a quote, not a product.

### Price

| | Per user per month | Notes |
|---|---|---|
| **Personal** | free | Everything, forever. Tips welcome. |
| **Business** | $8 (billed yearly, $96) | Invoice, terms, support by email within 2 working days, release heads-ups. |
| **Business, monthly** | $10 | The same, on a card, cancel any time. |
| **Commercial licence** | a quote | For companies that can't take GPL code. Usually Business plus a licence agreement. |

Minimum 3 seats, so a company of one isn't paying for a contract it doesn't
need. No upper tier yet: 24/7 support and an uptime promise aren't things one
person can keep, and we shouldn't sell them.

Who buys: an engineering lead with a team already on Claude Team or Enterprise.
They're paying Anthropic per seat already, and Shellby runs on that plan, so
$8 on top reads as "the desk for the thing we already bought". Who has to say
yes: IT or security, which is what phases 1 to 3 are for.

## What we don't build

- **A licence server or seat checks.** See above. They'd cost trust and
  wouldn't work.
- **A manager's dashboard of what each developer does.** Developers would
  stop using Shellby the day it arrived, and it means hosting people's work
  data. A team lead who wants numbers has Claude Code's own telemetry, which
  managed settings can already point at their collector.
- **Sign-in, SSO or user accounts.** Nothing here needs a server that knows who
  anyone is. Policy is a file on the PC; packs live in git.
- **A Shellby policy engine for Claude Code.** Claude Code already has one:
  `managed-settings.json`. We show it and work with it, never beside it.

## Phase 0: sell it before building more (no code)

The app is already signed, has a threat model and team packs. A company could
buy a seat today if there were somewhere to buy it.

- **getshellby.com/business**: what a seat gets, the price, a security page,
  **Buy seats** and **Ask for a quote**.
- **Payment through a merchant of record** (Paddle or Lemon Squeezy), not
  Stripe on its own: they collect sales tax and VAT everywhere, issue the
  invoices, take purchase orders and bank transfers, and fill in the vendor
  forms. A solo seller shouldn't be registering for VAT in 27 countries.
- **Terms**: a short subscription agreement (what support means, what it
  doesn't, refunds), a privacy note, and a DPA that mostly says Shellby
  processes nothing: your code and conversations stay on your PC and go only
  to Anthropic, under your own plan.
- **The security page**, written for the person filling in the questionnaire:
  - Every place Shellby talks to the internet, what it sends, and how to turn
    it off (updates, GitHub, Connections, community packs, crash reports,
    cloud routines). Today that list is spread across [CONNECTIONS.md](../CONNECTIONS.md)
    and [THREAT-MODEL.md](../THREAT-MODEL.md).
  - Signed by "Jacob Barford" through Azure Artifact Signing, with
    `SHA256SUMS.txt` on every release ([SIGNING.md](../SIGNING.md)).
  - An SBOM on each release (electron-builder's dependency list through
    `@cyclonedx/cyclonedx-npm`, attached to the GitHub release).
  - How to report a vulnerability, and how fast we answer.
- **A support inbox** with the 2-working-day promise, and a private
  GitHub Discussions category (or a shared Slack channel for bigger customers).
- **In the app, once**: About gets a line, "Using Shellby at work? Your company
  can [get seats](https://getshellby.com/business)." No nag, no counter, no
  second ask.

Done when: someone outside the dev's circle has paid an invoice.

## Phase 1: show the organisation's policy

IT's first question is "can we control it?". For Claude Code the answer is
already yes, through `%ProgramFiles%\ClaudeCode\managed-settings.json` (or the
registry, or server-managed settings): `permissions`, `allowManagedPermissionRulesOnly`,
`allowManagedHooksOnly`, `allowedMcpServers` / `deniedMcpServers`,
`strictKnownMarketplaces`, `disableBypassPermissionsMode`, `forceLoginOrgUUID`,
`env` and more. Shellby has to respect all of it, and make it visible, so a
developer never wonders why something didn't work.

Shellby already reads that file for telemetry (`src/main/telemetry-service.js`,
`MANAGED_SETTINGS`). This phase turns it into one reader everything shares:

- **`src/main/policy/claude.js`** reads the managed settings once and on change
  (file watch), and answers questions: is this MCP server allowed, can a user
  rule or hook take effect, is bypass mode off, which marketplaces are allowed.
- **Set by your organisation**: a lock and that label wherever policy decides
  something: rules and hooks in **Toolbox → Setup**, MCP servers, the bypass
  mode choice, mods. Locked rows show what the organisation set, read-only.
- **Team packs and deny rules work with it.** **Set it all up** marks the parts
  policy would refuse ("Your organisation only allows its own MCP servers")
  instead of writing settings Claude Code will ignore. The deny-rule card
  (`deny-rules.js`) doesn't offer what a managed rule already covers.
- **No writes.** Shellby never edits managed settings. It only reads them.

Done when: a PC with a strict managed-settings file (Claude Code's own
`settings-strict.json` example is a good fixture) shows every locked thing as
locked, and nothing Shellby offers fails silently.

## Phase 2: policy for Shellby's own features

Claude Code's policy doesn't know Shellby's phone notifications or community
packs exist. IT needs a switch for each thing that leaves the PC or isn't work.

- **Where it lives**: `HKLM\Software\Policies\Shellby` in the registry, which is
  what Group Policy and Intune write natively (as Chrome, Edge and VS Code do),
  with `%ProgramFiles%\Shellby\policy.json` for anyone who'd rather push a file.
  Only machine-wide locations, so a user can't override them. The registry wins
  if both exist.
- **An ADMX template** in the release, so an admin can tick boxes in the Group
  Policy editor instead of writing registry keys.
- **First keys**, each "on, off or not set" unless noted:

  | Key | What it controls |
  |---|---|
  | `Updates` | `auto`, `notify` or `off`. `off` means the company deploys versions itself (reuses the `managedBy` state in `updates.js` that Scoop and winget installs already use). |
  | `Connections` | Phone notifications, Discord, stream overlay, desk lighting, each on its own. |
  | `CommunityContent` | Community packs, skins, mods and add-ons from outside the PC. |
  | `TeamPackSources` | A list of git hosts or orgs whose team packs Shellby reads (say, `github.com/acme`). Not set means any repo. |
  | `CloudRoutines` | Routines that run in Anthropic's cloud. |
  | `CrashReports` | Sending crash reports. |
  | `Social` | Friends, the Reef and anything that shares with other people. |
  | `Play` | The games, Tides and Bugdex battles, for companies that want a work-only crab. On unless the policy turns it off. |
  | `LicensedTo` | A name (say, "Acme Ltd") shown in About as "Licensed to Acme Ltd". Not checked against anything; it's how an IT team says "we paid", and stops the phase 0 line from showing. |

- **One reader**, `src/main/policy/shellby.js`, next to the Claude Code one, and
  the same **Set by your organisation** lock in the panel. Settings a policy
  turns off disappear from menus rather than sitting greyed out where a game
  or Connections card would have been.
- **Toolbox → Setup → Policy** lists everything in force from both, so a
  developer (and the support inbox) can see it at a glance.

Done when: an e2e run with a fixture `policy.json` (registry is too much to
fake on CI) shows each key working and each switch locked.

## Phase 3: installs IT can push out

- **A per-machine installer** alongside today's per-user one: electron-builder
  `nsis` with `perMachine: true` as a second artifact (`Shellby-Setup-x.y.z-machine.exe`),
  installing to `%ProgramFiles%`, silent with `/S`. Intune, SCCM and PDQ
  all deploy that. An **MSI** (electron-builder's `msi` target) if a customer
  asks: some tools still only take MSI.
- **winget** is in progress (PR #446825); companies that use winget for
  installs get it there.
- **Updates under IT's control**: with `Updates` set to `off`, the per-machine
  build never downloads anything; IT ships the next installer themselves.
  Release notes link from the About screen so they can see what changed.
- **Release heads-ups** for Business customers: an email a few days before a
  release that changes something they set policy on, drawn from the `changes/`
  notes.

Done when: the per-machine build installs and uninstalls cleanly on a fresh
Windows VM with `/S`, and runs for a standard (non-admin) user.

## Phase 4: team setup across repositories

Team packs ([TEAM-PACKS.md](../TEAM-PACKS.md)) are per repository today. A
company with 40 repos wants one setup.

- **An organisation pack**: a pack in a repo of its own (`acme/shellby-team`,
  say) that applies to every repo under the same GitHub or GitLab owner. A repo's
  own `.shellby/team.json` adds to it, and wins where names clash.
  `TeamPackSources` from phase 2 says which org packs a PC trusts, so an
  org pack from a repo you just cloned from a stranger never applies.
- **Routines in packs**: add `routines` to the file next to `workflows`, with
  the same confirmation window and `{repo}` folder rule. A team's "check the
  dependencies every Monday" is then one click for everyone.
- **The trust rules don't change.** An org pack still switches nothing on by
  itself: same confirmations, same no-secrets rule. Anything a company needs
  every developer to run goes in managed settings (phase 1), not in a pack.
  The Team tab says so when it sees an org pack with hooks in it.
- **Version history**: since the pack is in git, the Team tab can show "changed
  by Sam on Thu 8 Oct" with the commit, so a teammate knows who to ask.

Done when: two fixture repos under one owner pick up the org pack, and a third
under another owner doesn't.

## Order and size

| Phase | Size | Gates revenue? |
|---|---|---|
| 0: sell it | a week, mostly writing and accounts | Yes: nothing sells without it |
| 1: show Claude Code's policy | 1–2 weeks | Yes: security asks first |
| 2: Shellby's own policy | 2 weeks | Yes for bigger companies |
| 3: per-machine installs | a few days, plus a VM to test on | Yes for anyone using Intune |
| 4: org packs and routines | 2–3 weeks | No: it's why teams stay, not why they buy |

Start phase 0 now and phase 1 alongside it: the first customer's security review
will say what phase 2 needs more precisely than this list does.

## Risks

- **Support load.** One person, a 2-working-day promise. Keep the promise
  small enough to keep, and raise the price before widening it.
- **Slow sales.** Companies take months to buy anything. Phase 0 costs little,
  so a slow start loses little, but don't build phase 4 on the hope of sales.
- **Anthropic ships something like it.** A Claude Code desktop app with team
  controls would cover some of this. Shellby's edge is that it's already built
  around managed settings rather than competing with them, and the crab.
- **Trust-based pay converts poorly.** Expect most companies that use it not to
  pay. The ones that do pay for the invoice, the support and the policy, so
  those have to be good.

## Open questions

- $8/$10, or $5 to get the first customers in?
- Paddle or Lemon Squeezy? (Both are merchants of record; compare payout
  countries and PO support.)
- Business name on the invoices and terms: "Jacob Barford", or a company formed
  for it? The signing name is the individual one for now.
- Is a private Slack channel for bigger customers worth the interruptions?
