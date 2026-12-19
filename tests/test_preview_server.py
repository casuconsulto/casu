import importlib.util, unittest
from pathlib import Path
spec = importlib.util.spec_from_file_location("preview_server", Path(__file__).parent.parent / "scripts" / "preview-server.py")
mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
BUNDLE = {"live": True, "fetched_at": "2026-12-19T23:20:00Z", "endpoint": "https://api.casuconsulto.click/casu/status.json",
 "status": {"generated_at": "2026-12-19T23:20:00Z", "source": "server structure derived", "structure_count": 2, "processes_total": 9, "stores_count": 1, "logs_count": 1,
            "host": {"loadavg": [0.1, 0.2, 0.3], "disk_free": 10, "disk_total": 20, "memory": {"MemTotal": "1 kB"}}, "auth": "public read-only"},
 "structure": {"items": [{"name": "casu", "markers": ["app.py"], "units": ["casu.service"], "has_data": True}]},
 "processes": {"total": 9, "by_name": {"python3": 4}},
 "stores": {"items": [{"project": "casu", "file": "data/x.db", "bytes": 3, "mtime": "2026-12-19T00:00:00Z"}]},
 "logs": {"items": [{"project": "casu", "file": "x.log", "bytes": 2, "mtime": "2026-12-19T00:00:00Z"}]}}
class PreviewLiveTest(unittest.TestCase):
    def test_render_live_counts_freshness(self):
        h = mod.render_live_html(BUNDLE)
        for marker in ["live fetched", "2026-12-19T23:20:00Z", "hosted structure", "processes", "state stores", "log inventory", "casu.service", "python3"]:
            self.assertIn(marker, h)
    def test_inject_replaces_marker(self):
        page = "a<!--casu-live-server:start-->old<!--casu-live-server:end-->b"
        out = mod.inject_live_html(page, BUNDLE)
        self.assertNotIn("old", out); self.assertIn("live fetched", out)
    def test_merge_labels_sources(self):
        out = mod.merge_panel_json({"generated_at": "snap"}, BUNDLE)
        self.assertEqual(out["snapshot_generated_at"], "snap")
        self.assertEqual(out["live_server_fetched_at"], BUNDLE["fetched_at"])
        self.assertIn("live", out["data_sources"]["server"])
    def test_health_live_counts(self):
        h = mod.health_payload(BUNDLE)
        self.assertTrue(h["ok"]); self.assertEqual(h["processes_total"], 9)
    def test_problems_banner_live_failure_outranks_snapshot(self):
        page = "<!--casu-problems:start-->snapshot<!--casu-problems:end-->"
        out = mod.inject_problems_banner(page, {"live": False, "error": "Timeout", "fetched_at": "t"})
        self.assertIn("live-failure (band 0)", out); self.assertIn("snapshot", out)
        self.assertEqual(mod.inject_problems_banner(page, BUNDLE), page)
    def test_fallback_labeled_not_live(self):
        h = mod.render_live_html({"live": False, "error": "Timeout", "fetched_at": "t"})
        self.assertIn("unavailable", h); self.assertIn("fallback snapshot", h)
if __name__ == "__main__":
    unittest.main()
class Stage4DualHostTest(unittest.TestCase):
    def test_cloudzy_render_and_inject(self):
        cz = dict(BUNDLE, label="cloudzy", endpoint="https://casu-host.preview.casuconsulto.click/status.json")
        cz["status"] = dict(BUNDLE["status"], host_label="cloudzy", units_running=39, units_failed=[],
                            host=dict(BUNDLE["status"]["host"], load_per_core=2.6))
        page = "x<!--casu-live-cloudzy:start-->old<!--casu-live-cloudzy:end-->y"
        out = mod.inject_live_html(page, BUNDLE, {"ec2": BUNDLE, "cloudzy": cz})
        self.assertIn("source label <strong>cloudzy</strong>", out)
        self.assertIn("load/core 2.6", out)
    def test_health_and_merge_carry_cloudzy(self):
        cz = {"live": True, "fetched_at": "t2", "status": {"structure_count": 61, "processes_total": 135,
              "units_running": 39, "units_failed": [], "host": {"load_per_core": 2.6}}}
        bundles = {"ec2": BUNDLE, "cloudzy": cz}
        h = mod.health_payload(BUNDLE, bundles)
        self.assertTrue(h["cloudzy"]["live"]); self.assertEqual(h["cloudzy"]["structure_count"], 61)
        merged = mod.merge_panel_json({"generated_at": "snap"}, BUNDLE, bundles)
        self.assertIn("server_cloudzy", merged); self.assertIn("cloudzy", merged["data_sources"]["server_cloudzy"])
    def test_banner_names_down_host(self):
        page = "<!--casu-problems:start-->snap"
        out = mod.inject_problems_banner(page, BUNDLE,
            {"ec2": BUNDLE, "cloudzy": {"live": False, "label": "cloudzy", "error": "Timeout", "fetched_at": "t"}})
        self.assertIn("cloudzy (Timeout", out)
