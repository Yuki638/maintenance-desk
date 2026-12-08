import contextlib
import csv
import io
import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import desk

HERE = Path(__file__).resolve().parent
RULES = desk.load_rules()
VENDORS = desk.load_vendors()
NODE = shutil.which("node")


def req(text, **kw):
    return {"id": "1", "tenant_name": "Test Tenant", "tenant_email": "t@example.com", "unit": "Unit 1",
            "text": text, **kw}


class TriageTest(unittest.TestCase):
    def tri(self, text):
        return desk.triage(text, RULES)

    def test_gas_smell_is_emergency_with_safety_advice_first(self):
        t = self.tri("I can smell gas in the hallway")
        self.assertEqual((t["urgency"], t["trade"]), ("emergency", "hvac"))
        self.assertIn("emergency number", t["advice"][0])
        messages, _ = desk.process(req("I can smell gas in the hallway"), RULES, VENDORS)
        body = messages["tenant"]["body"]
        self.assertLess(body.index("safety first"), body.index("Priority:"))
        self.assertTrue(messages["tenant"]["subject"].startswith("[EMERGENCY]"))

    def test_burst_pipe_is_emergency_plumbing(self):
        t = self.tri("A pipe burst and water is pouring everywhere")
        self.assertEqual((t["urgency"], t["trade"]), ("emergency", "plumbing"))

    def test_urgent_and_routine(self):
        self.assertEqual(self.tri("We have no hot water")["urgency"], "urgent")
        self.assertEqual(self.tri("Kitchen cupboard door hinge is loose")["urgency"], "routine")

    def test_tenant_saying_no_rush_lowers_the_score(self):
        a, b = self.tri("The tap is dripping"), self.tri("The tap is dripping, no rush")
        self.assertEqual(b["score"], a["score"] - 2)

    def test_vulnerable_occupant_raises_the_score(self):
        a = self.tri("Heating stopped last night")
        b = self.tri("Heating stopped last night and my mum is elderly")
        self.assertEqual(b["score"], a["score"] + 2)

    def test_keywords_match_whole_words_and_stems(self):
        self.assertTrue(desk._hit("leak*", "the roof is leaking"))
        self.assertTrue(desk._hit("tap", "the tap drips"))
        self.assertFalse(desk._hit("tap", "a tapestry fell off the wall"))
        self.assertFalse(desk._hit("rat", "the radiator is cold"))

    def test_curly_apostrophes_and_case(self):
        self.assertEqual(self.tri("The door WON’T LOCK")["urgency"], "urgent")

    def test_highest_trade_score_wins(self):
        t = self.tri("The dishwasher is leaking")  # appliance 4 beats plumbing leak 2
        self.assertEqual(t["trade"], "appliance")

    def test_no_keywords_falls_back_to_other_routine(self):
        t = self.tri("Hello, something is weird")
        self.assertEqual((t["trade"], t["urgency"], t["score"]), ("other", "routine", 0))

    def test_sample_inbox(self):
        expected = {
            "1001": ("emergency", "hvac", "V04"), "1002": ("emergency", "plumbing", "V02"),
            "1003": ("emergency", "electrical", "V03"), "1004": ("urgent", "hvac", "V04"),
            "1005": ("urgent", "appliance", "V05"), "1006": ("routine", "pest", "V06"),
            "1007": ("routine", "plumbing", "V01"), "1008": ("urgent", "plumbing", "V01"),
            "1009": ("urgent", "other", "V07"), "1010": ("routine", "appliance", "V05"),
        }
        for r in desk.load_inbox(HERE / "data" / "inbox.json"):
            t = self.tri(r["text"])
            vendor, _ = desk.route(t, VENDORS)
            self.assertEqual((t["urgency"], t["trade"], vendor["id"]), expected[r["id"]], r["id"])


class RouteTest(unittest.TestCase):
    def test_emergency_prefers_24_7_vendor_over_priority(self):
        vendor, why = desk.route({"trade": "plumbing", "urgency": "emergency"}, VENDORS)
        self.assertEqual(vendor["id"], "V02")
        self.assertIn("24/7", why)

    def test_non_emergency_takes_priority_one(self):
        vendor, _ = desk.route({"trade": "plumbing", "urgency": "urgent"}, VENDORS)
        self.assertEqual(vendor["id"], "V01")

    def test_missing_trade_goes_to_handyman(self):
        vendors = [v for v in VENDORS if "pest" not in v["trades"]]
        vendor, why = desk.route({"trade": "pest", "urgency": "routine"}, vendors)
        self.assertEqual(vendor["id"], "V07")
        self.assertIn("handyman", why)

    def test_no_vendor_at_all_leaves_it_to_the_manager(self):
        vendor, why = desk.route({"trade": "pest", "urgency": "routine"}, [])
        self.assertIsNone(vendor)
        messages, row = desk.process(req("mice in the kitchen"), RULES, [])
        self.assertIsNone(messages["vendor"])
        self.assertEqual(row["vendor"], "UNASSIGNED")
        self.assertIn("our maintenance team", messages["tenant"]["body"])

    def test_emergency_without_24_7_vendor_still_routes(self):
        vendors = [dict(v, after_hours=False) for v in VENDORS]
        vendor, why = desk.route({"trade": "plumbing", "urgency": "emergency"}, vendors)
        self.assertEqual(vendor["id"], "V01")
        self.assertIn("no 24/7", why)


class RunnerTest(unittest.TestCase):
    def test_missing_fields_are_rejected(self):
        with self.assertRaises(ValueError):
            desk.process({"id": "9", "text": "leak"}, RULES, VENDORS)

    def run_main(self, inbox, log):
        out = io.StringIO()
        with mock.patch("smtplib.SMTP", side_effect=AssertionError("dry run must not send")), \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
            code = desk.main([str(inbox), "--log", str(log)])
        return code, out.getvalue()

    def test_dry_run_prints_messages_and_logs_every_request(self):
        with tempfile.TemporaryDirectory() as d:
            log = Path(d) / "log.csv"
            code, out = self.run_main(HERE / "data" / "inbox.json", log)
            self.assertEqual(code, 0)
            self.assertIn("[EMERGENCY]", out)
            self.assertIn("nothing was sent", out)
            with open(log, encoding="utf-8") as f:
                rows = list(csv.DictReader(f))
            self.assertEqual(len(rows), 10)
            self.assertEqual({r["status"] for r in rows}, {"dry-run"})

    def test_csv_inbox_and_bad_rows(self):
        with tempfile.TemporaryDirectory() as d:
            inbox = Path(d) / "inbox.csv"
            with open(inbox, "w", newline="", encoding="utf-8") as f:
                w = csv.DictWriter(f, fieldnames=["id", "tenant_name", "tenant_email", "unit", "text"])
                w.writeheader()
                w.writerow({"id": "1", "tenant_name": "A B", "tenant_email": "a@example.com", "unit": "U1",
                            "text": "Sparks from the light switch"})
                w.writerow({"id": "2", "tenant_name": "", "tenant_email": "", "unit": "", "text": "x"})
            code, out = self.run_main(inbox, Path(d) / "log.csv")
            self.assertEqual(code, 1)  # one bad row
            self.assertIn("MD-1  EMERGENCY / electrical", out)


@unittest.skipUnless(NODE, "node not installed")
class JsParityTest(unittest.TestCase):
    """The demo page and the n8n Code node run triage.js; it must agree with desk.py."""

    def test_triage_js_matches_python(self):
        script = (
            "const fs=require('fs');const m=require('./triage.js');"
            "const rules=JSON.parse(fs.readFileSync('rules.json','utf8'));"
            "const vendors=m.mdParseVendors(fs.readFileSync('data/vendors.csv','utf8'));"
            "const inbox=JSON.parse(fs.readFileSync(0,'utf8'));"
            "console.log(JSON.stringify(inbox.map(r=>{const p=m.mdProcess(r,rules,vendors);"
            "return {messages:p.messages,log:p.log}})));"
        )
        extra = [req("Smoke coming from the oven", id="2001"),
                 req("No power anywhere, the breaker keeps tripping", id="2002"),
                 req("Wasps nest by the window, not urgent", id="2003"),
                 req("Weird noise", id="2004")]
        inbox = desk.load_inbox(HERE / "data" / "inbox.json") + extra
        out = subprocess.run([NODE, "-e", script], cwd=HERE, input=json.dumps(inbox), capture_output=True,
                             text=True, encoding="utf-8", check=True).stdout
        for r, js in zip(inbox, json.loads(out)):
            messages, row = desk.process(r, RULES, VENDORS)
            self.assertEqual(js["messages"], messages, r["id"])
            self.assertEqual(js["log"], row, r["id"])


class N8nWorkflowTest(unittest.TestCase):
    path = HERE / "n8n" / "maintenance-desk.workflow.json"

    def test_workflow_is_valid_and_wired(self):
        wf = json.loads(self.path.read_text(encoding="utf-8"))
        names = {n["name"] for n in wf["nodes"]}
        self.assertEqual(len(names), len(wf["nodes"]))
        for src, outs in wf["connections"].items():
            self.assertIn(src, names)
            for branch in outs["main"]:
                for link in branch:
                    self.assertIn(link["node"], names)
        types = {n["type"] for n in wf["nodes"]}
        for t in ("n8n-nodes-base.webhook", "n8n-nodes-base.gmailTrigger", "n8n-nodes-base.gmail",
                  "n8n-nodes-base.googleSheets", "n8n-nodes-base.code"):
            self.assertIn(t, types)

    def test_workflow_is_up_to_date_with_rules_and_triage_js(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location("build", HERE / "n8n" / "build_workflow.py")
        build = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(build)
        self.assertEqual(json.loads(self.path.read_text(encoding="utf-8")), build.workflow(),
                         "run: python n8n/build_workflow.py")

    @unittest.skipUnless(NODE, "node not installed")
    def test_code_nodes_run(self):
        """Run the Normalize + Triage Code nodes in node with n8n's $input / $() stubbed."""
        wf = json.loads(self.path.read_text(encoding="utf-8"))
        code = {n["name"]: n["parameters"]["jsCode"] for n in wf["nodes"] if n["type"] == "n8n-nodes-base.code"}
        harness = r"""
const fs = require('fs');
const code = JSON.parse(fs.readFileSync(0, 'utf8'));
const run = (src, items, named) => new Function('$input', '$', src)(
  { all: () => items }, name => ({ all: () => named[name] }));
const webhook = [{ json: { body: { name: 'Maya Patel', email: 'maya@example.com', unit: 'Flat 2',
  message: 'Strong smell of gas in the kitchen' } } }];
const gmail = [{ json: { id: 'abc', date: '2026-12-09T07:00:00Z', subject: 'Unit 4B - fridge broken',
  text: 'Fridge stopped working and the food is going off', from: { value: [{ name: 'Sam Novak', address: 'sam@example.com' }] } } }];
const norm = run(code['Normalize request'], webhook.concat(gmail), {});
const lines = fs.readFileSync('data/vendors.csv', 'utf8').trim().split(/\r?\n/);
const cols = lines.shift().split(',');
const rows = lines.map(l => ({ json: Object.fromEntries(l.split(',').map((c, i) => [cols[i], c])) }));
const out = run(code['Triage, route & write messages'], [], { 'Normalize request': norm, 'Read vendor sheet': rows });
console.log(JSON.stringify(out.map(o => o.json)));
"""
        res = subprocess.run([NODE, "-e", harness], cwd=HERE, input=json.dumps(code), capture_output=True,
                             text=True, encoding="utf-8")
        self.assertEqual(res.returncode, 0, res.stderr)
        out = json.loads(res.stdout)
        self.assertEqual([o["urgency"] for o in out], ["emergency", "urgent"])
        self.assertEqual(out[0]["vendor_email"], "hvac@example.com")
        self.assertEqual(out[1]["channel"], "email")
        self.assertEqual(out[1]["unit"], "Unit 4B")
        self.assertTrue(out[0]["tenant_subject"].startswith("[EMERGENCY]"))


if __name__ == "__main__":
    unittest.main()
