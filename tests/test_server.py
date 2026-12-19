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
