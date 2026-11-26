/**
 * Dashboard.jsx — Overview tab with charts, stats, recent activity, and quick metrics.
 * Uses only native SVG (no extra chart library needed).
 */
import { useMemo } from "react";

const TEST_LABELS = {
  "stop-ec2":          "Stop EC2",
  "terminate-ec2":     "Terminate EC2",
  "detach-lb":         "Detach LB",
  "reboot-ec2":        "Reboot EC2",
  "scale-asg":         "Scale Down",
  "cpu-stress":        "CPU Stress",
  "sg-block":          "SG Block",
  "az-failover":       "AZ Failover",
  "latency-inject":    "Latency Inject",
  "dns-failover":      "DNS Failover",
  "memory-pressure":   "Memory Pressure",
  "network-partition": "Network Partition",
};

function label(key) { return TEST_LABELS[key] || key; }

function formatDuration(secs) {
  if (secs == null) return null;
  if (secs >= 60) return `${Math.floor(secs / 60)}m ${secs % 60}s`;
  return `${secs}s`;
}

/** Compute sparkline SVG path from array of 0/1 values */
function sparkPath(values, w = 100, h = 24) {
  if (!values.length) return "";
  const step = w / Math.max(values.length - 1, 1);
  return values.map((v, i) => {
    const x = i * step;
    const y = h - (v * (h - 4)) - 2;
    return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
}

function Badge({ status }) {
  return (
    <span className={`badge badge-${status || "unknown"}`}>
      {status || "unknown"}
    </span>
  );
}

export default function Dashboard({ runs }) {
  const stats = useMemo(() => {
    const total   = runs.length;
    const passed  = runs.filter(r => r.status === "passed").length;
    const failed  = runs.filter(r => r.status === "failed").length;
    const running = runs.filter(r => r.status === "running" || r.status === "queued").length;
    const rate    = total > 0 ? Math.round((passed / total) * 100) : 100;

    // Per-test breakdown
    const perTest = {};
    for (const r of runs) {
      if (!perTest[r.test_name]) perTest[r.test_name] = { passed: 0, failed: 0 };
      if (r.status === "passed") perTest[r.test_name].passed++;
      if (r.status === "failed") perTest[r.test_name].failed++;
    }

    // Last 20 runs: 1=pass, 0=fail (for sparkline)
    const sparkValues = runs.slice(0, 20).reverse()
      .map(r => r.status === "passed" ? 1 : 0);

    // Average duration
    const withDuration = runs.filter(r => r.duration_seconds != null);
    const avgDuration  = withDuration.length
      ? Math.round(withDuration.reduce((s, r) => s + r.duration_seconds, 0) / withDuration.length)
      : null;

    // Unique tests
    const uniqueTests = new Set(runs.map(r => r.test_name)).size;

    // Most failed test
    const mostFailed = Object.entries(perTest)
      .sort((a, b) => b[1].failed - a[1].failed)[0] || null;

    // Recent 5 runs
    const recent = runs.slice(0, 5);

    return { total, passed, failed, running, rate, perTest, sparkValues, avgDuration, uniqueTests, mostFailed, recent };
  }, [runs]);

  // Donut segments
  const r = 45, cx = 50, cy = 50, circumference = 2 * Math.PI * r;
  const passOffset  = circumference - (stats.passed / Math.max(stats.total, 1)) * circumference;
  const failDash    = (stats.failed / Math.max(stats.total, 1)) * circumference;
  const runningDash = (stats.running / Math.max(stats.total, 1)) * circumference;

  return (
    <div className="dashboard-view">
      {/* ── Stat cards ── */}
      <div className="dash-cards">
        <div className="dash-card">
          <span className="dash-card-label">Total Runs</span>
          <span className="dash-card-value">{stats.total}</span>
        </div>
        <div className="dash-card dash-card-green">
          <span className="dash-card-label">Passed</span>
          <span className="dash-card-value">{stats.passed}</span>
        </div>
        <div className="dash-card dash-card-red">
          <span className="dash-card-label">Failed</span>
          <span className="dash-card-value">{stats.failed}</span>
        </div>
        <div className="dash-card dash-card-accent">
          <span className="dash-card-label">Pass Rate</span>
          <span className="dash-card-value">{stats.rate}%</span>
        </div>
        {stats.avgDuration != null && (
          <div className="dash-card dash-card-purple">
            <span className="dash-card-label">Avg Duration</span>
            <span className="dash-card-value">{formatDuration(stats.avgDuration)}</span>
          </div>
        )}
        {stats.uniqueTests > 0 && (
          <div className="dash-card">
            <span className="dash-card-label">Tests Used</span>
            <span className="dash-card-value">{stats.uniqueTests}</span>
          </div>
        )}
        {stats.running > 0 && (
          <div className="dash-card dash-card-amber">
            <span className="dash-card-label">In Progress</span>
            <span className="dash-card-value">{stats.running}</span>
          </div>
        )}
      </div>

      <div className="dash-charts-row">
        {/* ── Pass/fail donut ── */}
        <div className="dash-panel dash-donut-panel">
          <p className="dash-panel-title">Pass / Fail Breakdown</p>
          {stats.total === 0 ? (
            <div className="dash-empty">No runs yet</div>
          ) : (
            <div className="donut-wrap">
              <svg viewBox="0 0 100 100" className="donut-svg">
                <circle cx={cx} cy={cy} r={r} fill="none" stroke="var(--bg-3)" strokeWidth="10" />
                <circle
                  cx={cx} cy={cy} r={r}
                  fill="none"
                  stroke="var(--green)"
                  strokeWidth="10"
                  strokeDasharray={circumference}
                  strokeDashoffset={passOffset}
                  strokeLinecap="round"
                  transform={`rotate(-90 ${cx} ${cy})`}
                />
                {stats.failed > 0 && (
                  <circle
                    cx={cx} cy={cy} r={r}
                    fill="none"
                    stroke="var(--red)"
                    strokeWidth="10"
                    strokeDasharray={`${failDash} ${circumference - failDash}`}
                    strokeDashoffset={circumference - (stats.passed / Math.max(stats.total, 1)) * circumference}
                    strokeLinecap="round"
                    transform={`rotate(-90 ${cx} ${cy})`}
                    style={{ mixBlendMode: "normal" }}
                  />
                )}
                {stats.running > 0 && (
                  <circle
                    cx={cx} cy={cy} r={r}
                    fill="none"
                    stroke="var(--amber)"
                    strokeWidth="10"
                    strokeDasharray={`${runningDash} ${circumference - runningDash}`}
                    strokeDashoffset={circumference - ((stats.passed + stats.failed) / Math.max(stats.total, 1)) * circumference}
                    strokeLinecap="round"
                    transform={`rotate(-90 ${cx} ${cy})`}
                    style={{ opacity: 0.7 }}
                  />
                )}
                <text x={cx} y={cy - 4} textAnchor="middle" className="donut-label-pct">{stats.rate}%</text>
                <text x={cx} y={cy + 10} textAnchor="middle" className="donut-label-sub">pass rate</text>
              </svg>
              <div className="donut-legend">
                <span className="legend-dot" style={{ background: "var(--green)" }} /> Passed: {stats.passed}
                <br />
                <span className="legend-dot" style={{ background: "var(--red)" }} /> Failed: {stats.failed}
                {stats.running > 0 && (
                  <>
                    <br />
                    <span className="legend-dot" style={{ background: "var(--amber)" }} /> Running: {stats.running}
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        {/* ── Sparkline history ── */}
        <div className="dash-panel dash-spark-panel">
          <p className="dash-panel-title">Recent Run Outcomes (last {Math.min(stats.sparkValues.length, 20)})</p>
          {stats.sparkValues.length === 0 ? (
            <div className="dash-empty">No runs yet</div>
          ) : (
            <div className="spark-wrap">
              <svg viewBox="0 0 100 32" className="spark-chart-svg" preserveAspectRatio="none">
                <defs>
                  <linearGradient id="sparkGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.4" />
                    <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.02" />
                  </linearGradient>
                </defs>
                <path
                  d={sparkPath(stats.sparkValues, 100, 28) + ` L100,30 L0,30 Z`}
                  fill="url(#sparkGrad)"
                />
                <path
                  d={sparkPath(stats.sparkValues, 100, 28)}
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {/* Dots for each point */}
                {stats.sparkValues.map((v, i) => {
                  const step = 100 / Math.max(stats.sparkValues.length - 1, 1);
                  const x = i * step;
                  const y = 28 - (v * 24) - 2;
                  return (
                    <circle
                      key={i}
                      cx={x} cy={y} r="1.5"
                      fill={v === 1 ? "var(--green)" : "var(--red)"}
                    />
                  );
                })}
              </svg>
              <div className="spark-legend">
                <span className="spark-pass-dot" /> Pass &nbsp;
                <span className="spark-fail-dot" /> Fail
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── Per-test breakdown bars ── */}
      {Object.keys(stats.perTest).length > 0 && (
        <div className="dash-panel dash-breakdown-panel">
          <p className="dash-panel-title">Per-Test Breakdown</p>
          <div className="breakdown-list">
            {Object.entries(stats.perTest)
              .sort((a, b) => (b[1].passed + b[1].failed) - (a[1].passed + a[1].failed))
              .map(([testName, counts]) => {
                const total = counts.passed + counts.failed;
                const pct   = total > 0 ? Math.round((counts.passed / total) * 100) : 100;
                return (
                  <div className="breakdown-row" key={testName}>
                    <span className="breakdown-name">{label(testName)}</span>
                    <div className="breakdown-bar-bg">
                      <div
                        className="breakdown-bar-fill"
                        style={{
                          width: `${pct}%`,
                          background: pct >= 80 ? "var(--green)" : pct >= 50 ? "var(--amber)" : "var(--red)",
                        }}
                      />
                    </div>
                    <span className="breakdown-pct">{pct}%</span>
                    <span className="breakdown-counts">{counts.passed}✓ {counts.failed}✗</span>
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {/* ── Recent activity ── */}
      {stats.recent.length > 0 && (
        <div className="dash-panel dash-recent-panel">
          <p className="dash-panel-title">Recent Activity</p>
          <div className="recent-list">
            {stats.recent.map((run) => (
              <div className="recent-item" key={run.id}>
                <span className={`recent-dot recent-dot-${run.status}`} />
                <span className="recent-name">{label(run.test_name)}</span>
                <span className="recent-time">
                  {new Date(run.created_at).toLocaleString()}
                  {run.duration_seconds != null && ` · ${formatDuration(run.duration_seconds)}`}
                </span>
                <span className="recent-badge">
                  <Badge status={run.status} />
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Most failed test callout */}
      {stats.mostFailed && stats.mostFailed[1].failed > 0 && (
        <div className="dash-alert-card">
          <span className="dash-alert-icon">⚠</span>
          <div>
            <strong>Most Failures:</strong> {label(stats.mostFailed[0])}
            &ensp;—&ensp;{stats.mostFailed[1].failed} failure{stats.mostFailed[1].failed > 1 ? "s" : ""} recorded.
            Consider reviewing its AWS configuration.
          </div>
        </div>
      )}

      {stats.total === 0 && (
        <div className="dash-empty-full">
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2">
            <rect x="3" y="3" width="18" height="18" rx="2"/>
            <line x1="3" y1="9" x2="21" y2="9"/>
            <line x1="9" y1="21" x2="9" y2="9"/>
          </svg>
          <p>No test runs yet.</p>
          <p style={{ fontSize: 11, color: "var(--fg-3)" }}>
            Switch to the <strong>Tests</strong> tab, enable the safety guard, and run your first chaos experiment.
          </p>
        </div>
      )}
    </div>
  );
}
