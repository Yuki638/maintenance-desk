# Maintenance Desk

An automation for landlords and property managers. A tenant maintenance request comes in (web form or email), gets **triaged** (urgency and trade) by rules you can read, is **routed** to the right vendor from a vendor sheet, the **tenant, vendor and manager are updated**, and everything is **logged** to a sheet.

**Live demo:** https://yuki638.github.io/maintenance-desk/ (sample data, nothing is sent)

A Yuki Works studio showcase project. The tenants, vendors and addresses are fictional.

## What's in here

| Path | What it is |
| --- | --- |
| `rules.json` | The triage rules: trade keywords, urgency signals and points, thresholds, message templates. One file drives everything below. |
| `n8n/maintenance-desk.workflow.json` | Importable n8n workflow: Webhook + Gmail Trigger → Normalize → Google Sheets (vendors) → Triage/route → Gmail ×3 + Sheets log. Credentials are placeholders. |
| `desk.py` | Python runner, standard library only. Reads a CSV or JSON inbox, prints the messages (dry run, the default) or sends them over SMTP with `--send`, and appends to a CSV log. |
| `test_desk.py` | Tests for triage, routing and the runner. They also check that the JS and Python versions agree and that the n8n Code nodes run. |
| `index.html`, `app.js`, `building.js`, `triage.js`, `style.css` | The demo page (static, GitHub Pages): a section drawing of Alder Court, a fictional block of ten flats. Tap a flat and its request is lit, stamped, run down a drawn line to the trade on call and posted on a split-flap dispatch board. `?sample=1002` opens it with that request running. |
| `assets/fonts/` | Archivo and Martian Mono (SIL Open Font License, licence files alongside). |
| `REFERENCES.md` | The references behind the demo's art direction. |
| `data/` | Sample vendor sheet and 10 sample requests. |

## How it decides

- **Urgency** is a sum of points from signals found in the text (for example *smell of gas* +10, *burst* +8, *no hot water* +4, *baby* +2, *no rush* −2). **8+** is an emergency, **4+** is urgent, anything lower is routine. Emergencies put safety advice at the top of the tenant's message (for gas: leave the property and call the emergency number from outside).
- **Trade** is whichever of plumbing, electrical, appliance, HVAC, pest or general has the highest keyword score.
- **Vendor**: vendors who cover the trade, priority 1 first. For emergencies, 24/7 vendors go first. If nobody covers the trade, it goes to the handyman. If there is no vendor at all, the manager is told to assign one.

Keywords match whole words. A trailing `*` matches any ending, so `leak*` matches *leaks* and *leaking*.

## Run it

```bash
python desk.py                          # sample inbox, dry run: prints every message
python desk.py my_inbox.csv --log out/log.csv
python -m unittest                      # 22 tests (the JS checks need node)
python -m http.server                   # then open http://localhost:8000 for the demo
```

Inbox fields: `id, channel, received_at, tenant_name, tenant_email, unit, text`.
Vendor sheet: `id, name, trades (; separated), email, phone, after_hours (yes/no), priority`.

`--send` needs `SMTP_HOST` and `SMTP_FROM`, plus `SMTP_PORT`, `SMTP_USER` and `SMTP_PASSWORD` if your server wants them.

## n8n setup

1. Import `n8n/maintenance-desk.workflow.json`.
2. Connect Gmail and Google Sheets credentials on the nodes marked `REPLACE_ME`.
3. Create a spreadsheet with a **Vendors** tab (columns as in `data/vendors.csv`) and a **Requests** tab (ticket, received_at, channel, tenant_name, tenant_email, unit, trade, urgency, score, reasons, vendor, vendor_email, status). Put its ID in both Sheets nodes.
4. Label incoming repair emails `maintenance` in Gmail, or point the web form at the webhook: `POST {name, email, unit, message}`.

After editing `rules.json` or `triage.js`, run `python n8n/build_workflow.py` to rebuild the workflow (a test fails if you forget).

See [CASE-STUDY.md](CASE-STUDY.md) for the problem, the design and the limitations.

## License

MIT, see `LICENSE`.
