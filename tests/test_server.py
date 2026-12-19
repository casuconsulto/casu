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
  s=m.status(); self.assertTrue(s["ok"]); self.assertIn("read-only",s["mode"]); self.assertIn("auth owed",s["auth"])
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
