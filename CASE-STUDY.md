# Maintenance Desk: case study

*A Yuki Works studio project. It was built as a showcase, not for a client. All tenants, vendors and addresses in it are fictional.*

- **Live demo:** https://yuki638.github.io/maintenance-desk/ (try `?sample=1002` for the burst pipe)
- **Code:** https://github.com/Yuki638/maintenance-desk

![Alder Court after the morning's ten requests: the socket in flat 2A stamped emergency and sent down the line to the electrician on call](case/cover.jpg)

A 14-second loop of the desk at work is in [`case/loop.mp4`](case/loop.mp4) (poster: `case/loop.jpg`).

## The problem

For a small landlord or property manager, a maintenance request is a chain of small jobs:

- read the message and decide how urgent it really is,
- work out which trade it needs,
- find the right contractor (and at 9pm on a Sunday, one who answers),
- tell the tenant what happens next,
- send the contractor a usable work order,
- keep a record.

Done by hand, the risky part is the first step. A gas smell or a burst pipe sits in the same inbox as a dripping tap. The record-keeping is usually the first thing to slip.

## What it does

```
Tenant request ──► Intake ──► Triage ──► Route ──► Notify ──► Log
 (web form or       normalize   urgency +   vendor      tenant,     request
  email)            one shape   trade       sheet       vendor,     sheet
                                                         manager
```

1. **Intake.** A web form (n8n Webhook) or an email (Gmail Trigger on a `maintenance` label) arrives. Both are normalized to one shape: tenant, email, unit, text.
2. **Triage.** It decides urgency and trade with transparent rules:
   - *Urgency* is the sum of points for signals found in the text. *Smell of gas* is +10, *burst* +8, *no hot water* +4, *baby* +2, *no rush* −2. 8+ is an emergency, 4+ urgent, anything lower routine.
   - *Trade* is whichever of plumbing, electrical, appliance, HVAC, pest or general scores highest on its keywords.
   - Every decision carries its reasons: which words matched and how many points each added.
3. **Route.** It picks a vendor from the vendor sheet: those who cover the trade, priority 1 first. For emergencies, vendors with 24/7 cover go first. If no vendor covers the trade, it goes to the handyman; if there is no vendor at all, the manager is told to assign one.
4. **Notify.** It writes three messages. The tenant gets a reference, a priority and what happens next. For emergencies, **safety advice comes first** (for gas: leave, don't touch switches, call the emergency number from outside). The vendor gets a work order, and the manager gets a summary with the reasoning.
5. **Log.** One row per request goes into the request sheet.

![A burst pipe in flat 4B: water drips through the slab, the ticket is stamped emergency and the job runs to the 24/7 plumber](case/02-burst-pipe-desktop.jpg)

## How it's built

The rules live in **one file, `rules.json`**: keywords, points, thresholds, response targets and message templates. Three things run them:

| Part | What it is | How it's checked |
| --- | --- | --- |
| **n8n workflow** | Webhook + Gmail Trigger → Normalize (Code) → Google Sheets *Vendors* → Triage/route (Code) → Gmail to tenant, IF vendor → Gmail work order, Gmail to manager, Sheets append to *Requests*. Credentials and sheet ID are `REPLACE_ME` placeholders. | A test checks the wiring. Another runs both Code nodes in Node with n8n's `$input` / `$()` stubbed and checks the output. A third fails if the workflow is out of date with the rules. |
| **Python runner** (`desk.py`) | Standard library only. Reads a CSV or JSON inbox and a vendor CSV. Dry run (the default) prints every message; `--send` uses SMTP from environment variables. Appends to a CSV log and rejects requests with missing fields. | 22 `unittest` tests: triage (emergency, urgent, routine, negative signals, whole-word matching, curly apostrophes), routing (24/7 preference, handyman fallback, no vendor), the runner (dry run never touches SMTP, CSV inbox, bad rows). |
| **Demo page** | Static HTML/CSS/JS on GitHub Pages, running the same `triage.js` as the n8n Code node. A section drawing of a fictional block of ten flats is the interface (see *The demo* below). | A parity test runs `triage.js` under Node on the sample inbox plus extra cases and asserts the messages and log rows are identical to Python's. Scripted browser checks at 1440, 1600, 1024, 390 and 375 px: flat clicks, keyboard, interrupting a run, rewritten requests, the full morning, tabs, reduced motion, no console errors, no sideways scroll. |

The n8n Code node is generated from `rules.json` and `triage.js` by `n8n/build_workflow.py`, so the workflow, the runner and the demo can't drift apart without a test failing.

## The demo

The first version of the page looked like a generic admin panel: cards, badges, a pipeline list. The redesign makes **the building the interface**, so the automation is something you watch happen to a place rather than read about.

- **A cut-away section of Alder Court**, drawn like an architect's section with the front taken off: five storeys, two flats each, bathroom, kitchen and living room, hatched slabs, a stair core and a plant room. Each flat is a button. Tap one and its tenant's request comes in: the flat lights up and the fixture it's about (the stove, the sink, the socket behind the TV) turns red and pings. A burst pipe drips through the slab into the flat below.
- **The triage is stamped.** A work-order ticket is torn off with the tenant's words, matched words underlined. The points tick onto it one line at a time, then a rubber stamp comes down: EMERGENCY in crimson, URGENT in ochre, ROUTINE in green. This is the page's one signature moment. A small stamp also lands on the flat in the drawing.
- **The job travels along a drawn line** from the fixture, down to the floor, along the riser and across to the trade on call, like a route on a transit diagram. The trade's box goes dark, its lamp lights and the vendor's name is written in.
- **A split-flap dispatch board**, the only black element on the page, gets a row per job. The letters flip as the status moves through RECEIVED, TRIAGED, DISPATCHED, NOTIFIED and LOGGED. A finished job leaves a coloured pin beside its flat number.
- Below that are the three drafted notes (tenant, vendor, manager), a desk log of every step, and the rules as *General notes* with the schedule of urgency signals.
- **Play the morning** runs all ten sample requests in the order they arrived.

![The dispatch board after the morning, with the drafted notes and the desk log](case/03-dispatch-board-desktop.jpg)

**Art direction.** Warm drafting paper (#F1ECE2) and near-black ink, the studio crimson used only as stamp ink and for emergencies, ochre for urgent, green-grey for routine. Archivo is the only sans: wide and heavy for headlines, condensed capitals for drawing labels. Martian Mono is used for the ticket, the board and the log. The references (Perec, Chris Ware's *Building Stories*, Atelier Bow-Wow's section drawings, Solari departure boards, Beck's Tube map, office rubber stamps) are written down in [REFERENCES.md](REFERENCES.md), with what was taken from each.

**Motion** is tied to what the desk is doing: the ticket drops in, lines tick on, the stamp lands with a small overshoot and the ticket thuds, the route draws with an ease-in-out and carries a dot, and the flaps flip. With reduced motion the whole run happens instantly, with no pings, drips or flaps.

**Phone** is its own composition, not a squeezed desktop. The drawing comes first and is redrawn for a narrow screen: the trades sit in a 3×2 grid under the building, the route uses lanes below the plant room, labels are larger and room names are dropped. The board drops to flat, priority and status.

![On a phone: the building and its trades, the stamped ticket, the board](case/05-phone-building-ticket-board.jpg)

![How it decides: the rules as general notes, with the schedule of urgency signals](case/04-how-it-decides-desktop.jpg)

**Measured.** Lighthouse mobile on the live page: Performance 100, Accessibility 100, Best Practices 100, SEO 100. The page is about 76 KB of HTML, CSS and JS (uncompressed) plus two variable fonts, with no framework and no build step. Flats are keyboard buttons with spoken labels, the board has a plain-text version of every row for screen readers, and the message tabs follow the ARIA tabs pattern.

## Stack

- **n8n**: Webhook, Gmail Trigger, Code, Google Sheets, IF, Gmail
- **Python 3**, standard library only: `csv`, `json`, `re`, `smtplib`, `argparse`, `unittest`
- **Vanilla HTML, CSS, SVG and JavaScript**, no build step, hosted on **GitHub Pages**
- **Archivo** and **Martian Mono** (SIL Open Font License), self-hosted
- Node is used only by the tests, to run the JS

## Honest limitations

- **Keyword rules, not language understanding.** The rules miss phrasings they don't list, misspellings and other languages, and they don't understand negation ("no leak" still counts as a leak). They are transparent and predictable, which is the point, but someone has to tune them.
- **The points and thresholds are a reasonable starting point, not tuned on real data.** This project has not been run against real tenant requests, so there are no accuracy figures to quote.
- **The n8n workflow has not been run in a live n8n instance.** Its logic and wiring were tested offline (Code nodes executed in Node), but it has not been imported into n8n or connected to real Gmail or Sheets accounts. Node versions (Webhook v2, Gmail v2.1, Sheets v4.5, IF v2, Gmail Trigger v1.2) may need adjusting on older n8n installs.
- **`--send` (SMTP) has not been exercised against a real mail server.** Only the dry run is tested.
- **Email intake is basic.** The unit is read from the subject line ("Unit 4B …"). The sender's address is trusted as the tenant; it isn't checked against a tenant list.
- **First response only.** There is no follow-up lifecycle (visit booked, job done), no escalation if a vendor doesn't confirm, and no de-duplication of repeat reports.
- **Safety advice is generic.** It tells people to call their local emergency number; a real deployment should use the local numbers and the manager's own procedures. The desk never calls anyone itself.
- **Logs contain tenant contact details.** A real deployment needs a retention policy and access control on the sheet.
- **The drawing is fixed at ten flats.** Alder Court is a fictional, hand-built SVG section, and which fixture lights up is picked by a short keyword list. A real deployment would need its own building drawn, or a plainer view for large portfolios.
- **The demo is a replay, not a live desk.** The board, pins and log live in the page and reset on reload. Times on the board are the sample requests' own times.
