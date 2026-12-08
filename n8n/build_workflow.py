"""Build n8n/maintenance-desk.workflow.json from rules.json + triage.js, so the n8n
workflow runs exactly the same triage as desk.py and the demo page.

    python n8n/build_workflow.py
"""
import json
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
OUT = HERE / "maintenance-desk.workflow.json"
SHEET = {"__rl": True, "value": "REPLACE_WITH_SPREADSHEET_ID", "mode": "id"}
SHEETS_CRED = {"googleSheetsOAuth2Api": {"id": "REPLACE_ME", "name": "Google Sheets account"}}
GMAIL_CRED = {"gmailOAuth2": {"id": "REPLACE_ME", "name": "Gmail account"}}
LOG_COLUMNS = ["ticket", "received_at", "channel", "tenant_name", "tenant_email", "unit", "trade",
               "urgency", "score", "reasons", "vendor", "vendor_email", "status"]

NORMALIZE_JS = r"""// Web form (Webhook) and email (Gmail Trigger) arrive in different shapes: make them one.
const clean = (v, max = 200) => String(v == null ? '' : v).trim().slice(0, max);
return $input.all().map(({ json }) => {
  if (json.body) {
    const b = json.body;
    const req = {
      id: clean(b.id) || Date.now().toString(36).toUpperCase(),
      channel: 'web form',
      received_at: new Date().toISOString(),
      tenant_name: clean(b.name), tenant_email: clean(b.email), unit: clean(b.unit),
      text: clean(b.message, 5000),
    };
    const missing = ['tenant_name', 'tenant_email', 'unit', 'text'].filter(k => !req[k]);
    if (missing.length) throw new Error('Web form request is missing: ' + missing.join(', '));
    return { json: req };
  }
  const from = (json.from && json.from.value && json.from.value[0]) || {};
  const subject = clean(json.subject, 300);
  const unit = (subject.match(/\b(?:unit|flat|apt|apartment)\s*[\w-]+/i) || [])[0];
  return {
    json: {
      id: clean(json.id),
      channel: 'email',
      received_at: json.date || new Date().toISOString(),
      tenant_name: clean(from.name || from.address || 'Tenant'),
      tenant_email: clean(from.address),
      unit: unit || 'unit not given - see email',
      text: clean(subject + '\n' + (json.text || ''), 5000),
    },
  };
});
"""

TRIAGE_TAIL = r"""
// ---- run every request through triage -> route -> messages ----
const vendors = $('Read vendor sheet').all().map(i => mdVendorFromRow(i.json));
return $('Normalize request').all().map(item => {
  const p = mdProcess(item.json, RULES, vendors);
  const m = p.messages;
  return {
    json: {
      ...p.log,
      route_why: p.route_why,
      tenant_to: m.tenant.to, tenant_subject: m.tenant.subject, tenant_body: m.tenant.body,
      vendor_to: m.vendor ? m.vendor.to : '', vendor_subject: m.vendor ? m.vendor.subject : '',
      vendor_body: m.vendor ? m.vendor.body : '',
      manager_to: m.manager.to, manager_subject: m.manager.subject, manager_body: m.manager.body,
    },
  };
});
"""

NOTE = """## Maintenance Desk
Tenant request (web form or email) -> triage -> route to vendor -> notify tenant, vendor, manager -> log.

**Setup**
1. Connect your Gmail and Google Sheets credentials on the nodes marked REPLACE_ME.
2. Make a spreadsheet with two tabs: **Vendors** (id, name, trades, email, phone, after_hours, priority) and **Requests** (columns as in the log node). Put its ID in both Sheets nodes.
3. In Gmail, label incoming repair emails `maintenance`.
4. Web form: POST JSON `{name, email, unit, message}` to the webhook URL.

Triage rules live in the Code node (generated from rules.json by n8n/build_workflow.py)."""


def node(name, type_, version, position, parameters, **extra):
    return {"parameters": parameters, "id": str(uuid.uuid5(uuid.NAMESPACE_URL, "maintenance-desk/" + name)),
            "name": name, "type": type_, "typeVersion": version, "position": position, **extra}


def gmail(name, who, position):
    return node(name, "n8n-nodes-base.gmail", 2.1, position, {
        "sendTo": "={{ $json.%s_to }}" % who,
        "subject": "={{ $json.%s_subject }}" % who,
        "emailType": "text",
        "message": "={{ $json.%s_body }}" % who,
        "options": {"appendAttribution": False},
    }, credentials=GMAIL_CRED)


def workflow():
    rules = json.loads((ROOT / "rules.json").read_text(encoding="utf-8"))
    triage_js = (ROOT / "triage.js").read_text(encoding="utf-8")
    triage_code = "const RULES = %s;\n\n%s%s" % (json.dumps(rules, indent=1), triage_js, TRIAGE_TAIL)
    nodes = [
        node("Setup notes", "n8n-nodes-base.stickyNote", 1, [-40, -260],
             {"content": NOTE, "height": 320, "width": 520}),
        node("Web form request", "n8n-nodes-base.webhook", 2, [0, 120],
             {"httpMethod": "POST", "path": "maintenance-request", "responseMode": "onReceived", "options": {}},
             webhookId=str(uuid.uuid5(uuid.NAMESPACE_URL, "maintenance-desk/webhook"))),
        node("Email request", "n8n-nodes-base.gmailTrigger", 1.2, [0, 320], {
            "pollTimes": {"item": [{"mode": "everyMinute"}]},
            "simple": False,
            "filters": {"q": "label:maintenance is:unread"},
            "options": {},
        }, credentials=GMAIL_CRED),
        node("Normalize request", "n8n-nodes-base.code", 2, [240, 220], {"jsCode": NORMALIZE_JS}),
        node("Read vendor sheet", "n8n-nodes-base.googleSheets", 4.5, [480, 220], {
            "operation": "read",
            "documentId": SHEET,
            "sheetName": {"__rl": True, "value": "Vendors", "mode": "name"},
            "options": {},
        }, credentials=SHEETS_CRED, executeOnce=True, alwaysOutputData=True),
        node("Triage, route & write messages", "n8n-nodes-base.code", 2, [720, 220], {"jsCode": triage_code}),
        gmail("Email tenant", "tenant", [980, 20]),
        node("Vendor assigned?", "n8n-nodes-base.if", 2, [980, 220], {
            "conditions": {
                "options": {"caseSensitive": True, "leftValue": "", "typeValidation": "strict"},
                "conditions": [{
                    "id": str(uuid.uuid5(uuid.NAMESPACE_URL, "maintenance-desk/if-vendor")),
                    "leftValue": "={{ $json.vendor_to }}", "rightValue": "",
                    "operator": {"type": "string", "operation": "notEmpty", "singleValue": True},
                }],
                "combinator": "and",
            },
            "options": {},
        }),
        gmail("Email vendor work order", "vendor", [1220, 200]),
        gmail("Email manager", "manager", [980, 420]),
        node("Log to request sheet", "n8n-nodes-base.googleSheets", 4.5, [980, 620], {
            "operation": "append",
            "documentId": SHEET,
            "sheetName": {"__rl": True, "value": "Requests", "mode": "name"},
            "columns": {
                "mappingMode": "defineBelow",
                "value": {c: "={{ $json.%s }}" % c for c in LOG_COLUMNS},
                "matchingColumns": [],
                "schema": [{"id": c, "displayName": c, "required": False, "defaultMatch": False,
                            "display": True, "type": "string", "canBeUsedToMatch": True} for c in LOG_COLUMNS],
            },
            "options": {},
        }, credentials=SHEETS_CRED),
    ]

    def to(*names):
        return {"main": [[{"node": n, "type": "main", "index": 0} for n in names]]}

    connections = {
        "Web form request": to("Normalize request"),
        "Email request": to("Normalize request"),
        "Normalize request": to("Read vendor sheet"),
        "Read vendor sheet": to("Triage, route & write messages"),
        "Triage, route & write messages": to("Email tenant", "Vendor assigned?", "Email manager",
                                             "Log to request sheet"),
        "Vendor assigned?": {"main": [[{"node": "Email vendor work order", "type": "main", "index": 0}], []]},
    }
    return {"name": "Maintenance Desk", "nodes": nodes, "connections": connections, "active": False,
            "settings": {"executionOrder": "v1"}, "pinData": {}}


if __name__ == "__main__":
    OUT.write_text(json.dumps(workflow(), indent=2) + "\n", encoding="utf-8")
    print("wrote", OUT)
