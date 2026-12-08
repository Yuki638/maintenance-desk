# Maintenance Desk: case study

*A Yuki Works studio project. It was built as a showcase, not for a client. All tenants, vendors and addresses in it are fictional.*

- **Live demo:** https://yuki638.github.io/maintenance-desk/ (try `?sample=1001` for the gas-leak emergency)
- **Code:** https://github.com/Yuki638/maintenance-desk

![Overview: a gas-smell request run through the desk](shots/01-overview-gas-emergency.png)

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

![Triage, routing and the generated tenant message for the emergency](shots/02-triage-route-messages.png)

## How it's built

The rules live in **one file, `rules.json`**: keywords, points, thresholds, response targets and message templates. Three things run them:

| Part | What it is | How it's checked |
| --- | --- | --- |
| **n8n workflow** | Webhook + Gmail Trigger → Normalize (Code) → Google Sheets *Vendors* → Triage/route (Code) → Gmail to tenant, IF vendor → Gmail work order, Gmail to manager, Sheets append to *Requests*. Credentials and sheet ID are `REPLACE_ME` placeholders. | A test checks the wiring. Another runs both Code nodes in Node with n8n's `$input` / `$()` stubbed and checks the output. A third fails if the workflow is out of date with the rules. |
| **Python runner** (`desk.py`) | Standard library only. Reads a CSV or JSON inbox and a vendor CSV. Dry run (the default) prints every message; `--send` uses SMTP from environment variables. Appends to a CSV log and rejects requests with missing fields. | 22 `unittest` tests: triage (emergency, urgent, routine, negative signals, whole-word matching, curly apostrophes), routing (24/7 preference, handyman fallback, no vendor), the runner (dry run never touches SMTP, CSV inbox, bad rows). |
| **Demo page** | Static HTML/CSS/JS on GitHub Pages, running the same `triage.js` as the n8n Code node. Pick one of 10 sample requests or type your own, then watch the pipeline step through. Matched words are highlighted, the score meter shows the thresholds, and there are tabs for the three messages, a request sheet that fills up, and a run log. | A parity test runs `triage.js` under Node on the sample inbox plus extra cases. It asserts the messages and log rows are identical to Python's. Checked in the browser at desktop and 375px, with keyboard tabs, no console errors, and a reduced-motion fallback. |

The n8n Code node is generated from `rules.json` and `triage.js` by `n8n/build_workflow.py`, so the workflow, the runner and the demo can't drift apart without a test failing.

![Urgent case: no heating with a newborn at home](shots/03-urgent-heating-newborn.png)

![The demo at 390px wide](shots/04-mobile-375.png)

## Stack

- **n8n**: Webhook, Gmail Trigger, Code, Google Sheets, IF, Gmail
- **Python 3**, standard library only: `csv`, `json`, `re`, `smtplib`, `argparse`, `unittest`
- **Vanilla HTML, CSS and JavaScript**, no build step, hosted on **GitHub Pages**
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
