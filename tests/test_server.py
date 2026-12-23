import importlib.util, json, os, sys, tempfile, unittest
from pathlib import Path
spec=importlib.util.spec_from_file_location("casu_server", Path(__file__).parents[1]/"server/app.py")
m=importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
class T(unittest.TestCase):
 def test_structure_stores_logs_no_content(self):
  with tempfile.TemporaryDirectory() as d:
   root=Path(d); (root/"proj/data").mkdir(parents=True); (root/"proj/app.py").write_text("x"); (root/"proj/data/x.db").write_bytes(b"secret"); (root/"proj/a.log").write_text("secretlog")
   self.assertEqual(m.structure(root)["items"][0]["name"],"proj")
   self.assertEqual(m.stores(root)["count"],1); self.assertNotIn("secret",json.dumps(m.stores(root)))
   self.assertEqual(m.logs(root)["count"],1); self.assertNotIn("secretlog",json.dumps(m.logs(root)))
 def test_status_readonly_auth_note(self):
  s=m.status(); self.assertTrue(s["ok"]); self.assertIn("read-only",s["mode"]); self.assertEqual(s["auth"],"login required for actions"); self.assertNotIn("sensitive",s["auth"])
 def test_processes_names_only(self):
  p=m.processes(); self.assertIn("by_name",p)
if __name__=="__main__": unittest.main()
class Stage4Test(unittest.TestCase):
 def test_multi_root_structure_labels(self):
  with tempfile.TemporaryDirectory() as d:
   a=Path(d)/"preview"; b=Path(d)/"projects"
   (a/"staticky/dist").mkdir(parents=True); (b/"svc/data").mkdir(parents=True)
   (b/"svc/data/x.db").write_bytes(b"s"); (b/"svc/run.log").write_text("logsecret")
   st=m.structure([a,b]); names=[i["name"] for i in st["items"]]
   self.assertEqual(names,["preview/staticky","projects/svc"])
   self.assertEqual(st["host_label"],m.HOST_LABEL)
   self.assertEqual(m.stores([a,b])["count"],1)
   self.assertNotIn("logsecret",json.dumps(m.logs([a,b])))
 def test_status_capacity_fields(self):
  s=m.status(); h=s["host"]
  for k in ["cpu_count","load_per_core","disk_free_ratio","mem_total_kb","mem_available_ratio"]:
   self.assertIn(k,h)
  self.assertIn("units_running",s); self.assertTrue(any(e.endswith("/units.json") for e in s["endpoints"]))
 def test_units_names_only(self):
  u=m.units(); self.assertIn("running",u); self.assertIn("failed",u)

class HostAuditTest(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory(); self.old=m.AUDIT_STORE
  m.AUDIT_STORE=str(Path(self.tmp.name)/"audit-history.jsonl")
 def tearDown(self):
  m.AUDIT_STORE=self.old; self.tmp.cleanup()
 def test_collectors_subset_cooldown_cached_labeled(self):
  out=m.run_collectors(["load","memory"],trigger="test")
  self.assertTrue(out["ok"]); self.assertFalse(out["results"]["load"]["cached"])
  self.assertIn("load_per_core",out["results"]["load"]["values"])
  again=m.run_collectors(["load"],trigger="test")
  self.assertTrue(again["results"]["load"]["cached"])
  self.assertIn("cooldown_s",again["results"]["load"])
 def test_unknown_collector_refused(self):
  out=m.run_collectors(["nope"]); self.assertFalse(out["ok"]); self.assertIn("collectors",out)
 def test_storage_audit_where_usage_sits_budget_partial(self):
  with tempfile.TemporaryDirectory() as d:
   root=Path(d); (root/"big").mkdir(); (root/"big/a.bin").write_bytes(b"x"*5000)
   (root/"small").mkdir(); (root/"small/b.bin").write_bytes(b"y"*10)
   values,detail=m._collect_storage_audit([root])
   self.assertEqual(values["scanned_bytes"],5010); self.assertFalse(detail["partial"])
   self.assertTrue(detail["top_dirs"][0]["path"].endswith("/big"))
   self.assertEqual(detail["largest_files"][0]["file"],"big/a.bin")
   v2,d2=m._collect_storage_audit([root],max_entries=1)
   self.assertTrue(d2["partial"]); self.assertEqual(v2["partial"],1)
 def test_audit_payload_trends_and_history(self):
  m.run_collectors(["load"],trigger="test",force=True)
  m.run_collectors(["load"],trigger="test",force=True)
  payload=m.audit_payload(); load=payload["collectors"]["load"]
  self.assertIsNotNone(load["last_run"]); self.assertGreaterEqual(load["trend"]["points"],2)
  self.assertIn("storage-audit",payload["collectors"])
  self.assertEqual(payload["collectors"]["storage-audit"]["cost"],"heavy")
  hist=m.audit_history_payload("load",10); self.assertGreaterEqual(hist["count"],2)
 def test_registry_doctor_stale_labeled(self):
  old=m.REGISTRY_DOCTOR_FILE
  try:
   m.REGISTRY_DOCTOR_FILE=str(Path(self.tmp.name)/"missing.json")
   rd=m.registry_doctor(); self.assertFalse(rd["live"]); self.assertTrue(rd["stale"])
   f=Path(self.tmp.name)/"registry-doctor.json"
   f.write_text(json.dumps({"generated_at":"2020-01-01T00:00:00Z","status":{"projects":1}}))
   m.REGISTRY_DOCTOR_FILE=str(f); rd=m.registry_doctor()
   self.assertFalse(rd["live"]); self.assertTrue(rd["stale"]); self.assertGreater(rd["age_seconds"],7200)
   f.write_text(json.dumps({"generated_at":m.now(),"status":{"projects":2}}))
   rd=m.registry_doctor(); self.assertTrue(rd["live"]); self.assertFalse(rd["stale"])
  finally: m.REGISTRY_DOCTOR_FILE=old
