"""Maintenance Desk: triage tenant maintenance requests, route them to a vendor,
write the tenant / vendor / manager updates and log every request.

Standard library only. Dry run (the default) prints the messages instead of sending.

    python desk.py                       # sample inbox, dry run
    python desk.py my_inbox.csv --log out/log.csv
    python desk.py my_inbox.json --send  # real email via SMTP_* environment variables
"""
import argparse
import csv
import json
import os
import re
import smtplib
import sys
from email.message import EmailMessage
from pathlib import Path

HERE = Path(__file__).resolve().parent
LOG_FIELDS = ["ticket", "received_at", "channel", "tenant_name", "tenant_email", "unit",
              "trade", "urgency", "score", "reasons", "vendor", "vendor_email", "status"]
REQUIRED = ["tenant_name", "tenant_email", "unit", "text"]


# ---------- loading ----------

def load_rules(path=HERE / "rules.json"):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def load_vendors(path=HERE / "data" / "vendors.csv"):
    with open(path, newline="", encoding="utf-8") as f:
        return [{**row,
                 "trades": [t.strip() for t in row["trades"].split(";") if t.strip()],
                 "after_hours": row["after_hours"].strip().lower() == "yes",
                 "priority": int(row["priority"])} for row in csv.DictReader(f)]


def load_inbox(path):
    path = Path(path)
    if path.suffix.lower() == ".csv":
        with open(path, newline="", encoding="utf-8") as f:
            return list(csv.DictReader(f))
    return json.loads(path.read_text(encoding="utf-8"))


# ---------- triage ----------

def normalize(text):
    return " ".join(str(text).replace("’", "'").lower().split())


def _hit(keyword, text):
    """Whole-word match; a trailing * allows any ending (leak* = leaks, leaking)."""
    stem = keyword.endswith("*")
    pattern = r"\b" + re.escape(keyword.rstrip("*")) + ("" if stem else r"\b")
    return re.search(pattern, text) is not None


def triage(text, rules):
    t = normalize(text)
    scores, hits = {}, {}
    for trade, spec in rules["trades"].items():
        found = [k for k in spec["keywords"] if _hit(k, t)]
        scores[trade] = sum(spec["keywords"][k] for k in found)
        hits[trade] = found
    best = max(scores, key=lambda k: scores[k])  # first in rules order wins a tie
    trade = best if scores[best] > 0 else "other"

    signals = []
    for s in rules["signals"]:
        found = [k for k in s["keywords"] if _hit(k, t)]
        if found:
            signals.append({"id": s["id"], "label": s["label"], "points": s["points"],
                            "hits": found, "advice": s.get("advice")})
    score = sum(s["points"] for s in signals)
    th = rules["thresholds"]
    urgency = "emergency" if score >= th["emergency"] else "urgent" if score >= th["urgent"] else "routine"
    return {
        "trade": trade,
        "trade_scores": scores,
        "trade_hits": hits[trade] if scores[best] > 0 else [],
        "urgency": urgency,
        "score": score,
        "signals": signals,
        "advice": [s["advice"] for s in signals if s["advice"]],
    }


# ---------- routing ----------

def route(tri, vendors):
    """Pick a vendor for the trade; emergencies prefer 24/7 vendors, then priority (1 = first choice)."""
    trade = tri["trade"]
    pool = [v for v in vendors if trade in v["trades"]]
    why = "covers " + trade
    if not pool:
        pool = [v for v in vendors if "other" in v["trades"]]
        why = "no %s vendor on file, sent to general handyman" % trade
    if not pool:
        return None, "no vendor on file, manager must assign"
    if tri["urgency"] == "emergency":
        vendor = sorted(pool, key=lambda v: (not v["after_hours"], v["priority"]))[0]
        why += ", 24/7 cover" if vendor["after_hours"] else ", no 24/7 vendor on file"
    else:
        vendor = sorted(pool, key=lambda v: v["priority"])[0]
    return vendor, "%s, priority %d" % (why, vendor["priority"])


# ---------- messages ----------

def _fill(template, ctx):
    return re.sub(r"\{(\w+)\}", lambda m: str(ctx.get(m.group(1), m.group(0))), template)


def compose(req, tri, vendor, route_why, rules):
    u = rules["urgency"][tri["urgency"]]
    trade_label = rules["trades"][tri["trade"]]["label"]
    advice = "".join("- %s\n" % a for a in tri["advice"])
    ctx = {
        **req,
        "ticket": "MD-%s" % req["id"],
        "tenant_first": req["tenant_name"].split()[0],
        "subject_prefix": "[EMERGENCY] " if tri["urgency"] == "emergency" else "",
        "urgency_label": u["label"],
        "target": u["target"],
        "trade_label": trade_label,
        "trade_why": "matched " + ", ".join(tri["trade_hits"]) if tri["trade_hits"] else "no trade keywords matched",
        "vendor_name": vendor["name"] if vendor else "our maintenance team",
        "route_why": route_why,
        "score": tri["score"],
        "reasons": "; ".join("%s %+d" % (s["label"], s["points"]) for s in tri["signals"]) or "no urgency signals",
        "safety": "IMPORTANT - your safety first:\n%s\n" % advice if advice else "",
        "manager_safety": "Safety advice sent to tenant:\n%s" % advice if advice else "",
        "desk_name": rules["desk_name"],
    }
    tpl = rules["templates"]

    def msg(who, to):
        return {"to": to, "subject": _fill(tpl[who + "_subject"], ctx), "body": _fill(tpl[who + "_body"], ctx)}

    return {
        "tenant": msg("tenant", req["tenant_email"]),
        "vendor": msg("vendor", vendor["email"]) if vendor else None,
        "manager": msg("manager", rules["manager_email"]),
    }


def process(req, rules, vendors):
    """One request through the whole pipeline. Returns (messages, log_row)."""
    missing = [k for k in REQUIRED if not str(req.get(k, "")).strip()]
    if missing:
        raise ValueError("request %s is missing %s" % (req.get("id", "?"), ", ".join(missing)))
    req = {"channel": "web form", "received_at": "", **req}
    tri = triage(req["text"], rules)
    vendor, why = route(tri, vendors)
    messages = compose(req, tri, vendor, why, rules)
    row = {
        "ticket": "MD-%s" % req["id"], "received_at": req["received_at"], "channel": req["channel"],
        "tenant_name": req["tenant_name"], "tenant_email": req["tenant_email"], "unit": req["unit"],
        "trade": tri["trade"], "urgency": tri["urgency"], "score": tri["score"],
        "reasons": "; ".join(s["label"] for s in tri["signals"]),
        "vendor": vendor["name"] if vendor else "UNASSIGNED",
        "vendor_email": vendor["email"] if vendor else "",
        "status": "notified",
    }
    return messages, row


# ---------- output ----------

def send_email(msg):
    host = os.environ.get("SMTP_HOST")
    sender = os.environ.get("SMTP_FROM")
    if not host or not sender:
        raise SystemExit("--send needs SMTP_HOST and SMTP_FROM (and SMTP_USER / SMTP_PASSWORD if your server wants them)")
    m = EmailMessage()
    m["From"], m["To"], m["Subject"] = sender, msg["to"], msg["subject"]
    m.set_content(msg["body"])
    with smtplib.SMTP(host, int(os.environ.get("SMTP_PORT", "587"))) as s:
        s.starttls()
        if os.environ.get("SMTP_USER"):
            s.login(os.environ["SMTP_USER"], os.environ.get("SMTP_PASSWORD", ""))
        s.send_message(m)


def append_log(path, rows):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    new = not path.exists() or path.stat().st_size == 0
    with open(path, "a", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=LOG_FIELDS)
        if new:
            w.writeheader()
        w.writerows(rows)


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("inbox", nargs="?", default=HERE / "data" / "inbox.json", help="CSV or JSON list of requests")
    p.add_argument("--vendors", default=HERE / "data" / "vendors.csv")
    p.add_argument("--rules", default=HERE / "rules.json")
    p.add_argument("--log", default=HERE / "out" / "log.csv", help="CSV the requests are logged to")
    p.add_argument("--send", action="store_true", help="really send email (default: dry run, print only)")
    args = p.parse_args(argv)

    rules, vendors = load_rules(args.rules), load_vendors(args.vendors)
    rows, failed = [], 0
    for req in load_inbox(args.inbox):
        try:
            messages, row = process(req, rules, vendors)
        except ValueError as e:
            print("SKIPPED:", e, file=sys.stderr)
            failed += 1
            continue
        print("=" * 72)
        print("%s  %s / %s (score %s) -> %s" % (row["ticket"], row["urgency"].upper(), row["trade"],
                                                 row["score"], row["vendor"]))
        for who in ("tenant", "vendor", "manager"):
            msg = messages[who]
            if msg is None:
                continue
            if args.send:
                send_email(msg)
                print("  sent to %s: %s" % (who, msg["to"]))
            else:
                print("\n--- %s  To: %s\n    Subject: %s\n" % (who.upper(), msg["to"], msg["subject"]))
                print("    " + msg["body"].replace("\n", "\n    "))
        row["status"] = "notified" if args.send else "dry-run"
        rows.append(row)
    append_log(args.log, rows)
    print("=" * 72)
    print("%d request(s) processed, %d skipped, logged to %s%s" % (
        len(rows), failed, args.log, "" if args.send else "  (dry run: nothing was sent)"))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
