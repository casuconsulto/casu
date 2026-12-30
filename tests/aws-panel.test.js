import { describe, expect, test } from "bun:test";
import { AWS_PANEL_JS, awsEmbedHtml, renderAwsSection } from "../src/aws-panel.js";
import { PANEL_TABS } from "../src/panel.js";

const derived = {
  collectedAt: "2026-12-30T00:06:58Z", snapshotAgeHours: 1,
  credits: { initialUsd: 120, estimatedRemainingUsd: 106.83, rows: [] },
  runway: { freePlanDaysLeft: 151, burnAvgUsdPerDay: 0.45, allowanceUsdPerDay: 0.71,
    freePlanExpiry: "2027-05-30", projectedCreditsAtExpiryUsd: 39 },
  egress: { month: "2026-12", mtdGb: 100.07, freeGb: 100, pctUsed: 100,
    evenPaceGb: 96.77, pace7GbPerDay: 2.6,
    projectedMonthEndGb: [102, 105], projectedOverageUsd: [0.18, 0.45] },
  budget: { status: "ok", mtdGrossUsd: 13.13, limitUsd: 21, pctOfLimit: 63,
    forecastUsd: 13.57, creditAppliedUsd: -13.13, mtdNetUsd: 0, byService: {} },
  spot: { rows: [], scenarios: [], fixedMonthlyUsd: 9.65 },
  inventory: { instances: [] },
  problems: [{ level: "over", id: "egress-over", message: "egress 100.07gb past 100gb free tier" }],
};

describe("aws panel section", () => {
  test("tab registered after server ec2", () => {
    const ids = PANEL_TABS.map((t) => t.id);
    expect(ids).toContain("aws");
    expect(ids.indexOf("aws")).toBe(ids.indexOf("server-ec2") + 1);
  });
  test("embed carries derived json, script-breakout escaped", () => {
    const html = renderAwsSection({ ...derived, note: "</script><b>x</b>" });
    expect(html).toContain("<!--casu-aws:start-->");
    expect(html).not.toContain("</script><b>");
    expect(html).toContain("106.83");
  });
  test("null data embeds null, renderer names unavailable", () => {
    expect(awsEmbedHtml(null)).toContain(">null</script>");
    expect(AWS_PANEL_JS).toContain("aws budget data unavailable");
  });
  test("renderer covers all five units", () => {
    for (const unit of ["runway", "budget", "egress", "spot", "services"])
      expect(AWS_PANEL_JS).toContain(`'${unit}'`);
  });
});
