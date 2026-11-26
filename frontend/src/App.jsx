import { useEffect, useRef, useState, useCallback } from "react";
import { api, streamRunLogs } from "./api/client";
import { exportSinglePDF, exportBulkPDF } from "./utils/pdf";
import Dashboard from "./components/Dashboard";

/* ── Test metadata ── */
const TEST_DETAILS = {
  "stop-ec2":          ["Stop EC2",                "Stops one ASG instance and measures replacement recovery."],
  "terminate-ec2":     ["Terminate EC2",           "Terminates one instance and verifies desired capacity recovery."],
  "detach-lb":         ["Detach LB Target",        "Deregisters a target and verifies traffic failover."],
  "reboot-ec2":        ["Reboot EC2",              "Reboots one target while checking ALB availability."],
  "scale-asg":         ["Force Scale Down",        "Reduces ASG capacity, then restores it automatically."],
  "cpu-stress":        ["CPU Stress Scale-Out",    "Uses SSM to trigger CloudWatch and ASG scale-out."],
  "sg-block":          ["Security Group Block",    "Blocks one dedicated target and checks ALB failover."],
  "az-failover":       ["AZ Failover Simulation",  "Simulates an AZ outage and validates cross-AZ traffic rerouting."],
  "latency-inject":    ["Network Latency Inject",  "Injects 500 ms network latency via SSM and checks ALB timeout handling."],
  "dns-failover":      ["DNS Failover Test",       "Simulates Route 53 primary endpoint failure and measures failover time."],
  "memory-pressure":   ["Memory Pressure Test",    "Stresses instance RAM via SSM to trigger CloudWatch alarm and scale-out."],
  "network-partition": ["Network Partition",       "Isolates one instance with iptables rules and verifies ALB drain time."],
};

function readableName(key) { return TEST_DETAILS[key]?.[0] || key; }

function formatDuration(secs) {
  if (secs == null) return null;
  if (secs >= 60) return `${Math.floor(secs / 60)}m ${secs % 60}s`;
  return `${secs}s`;
}

/* ── Icons ── */
const ShieldIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
    <path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5L12 1z"/>
  </svg>
);
const RefreshIcon = () => (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="23 4 23 10 17 10"/>
    <polyline points="1 20 1 14 7 14"/>
    <path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15"/>
  </svg>
);
const WarnIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
    style={{ flexShrink: 0 }}>
    <circle cx="12" cy="12" r="10"/>
    <line x1="12" y1="8" x2="12" y2="12"/>
    <line x1="12" y1="16" x2="12.01" y2="16"/>
  </svg>
);
const DownloadIcon = () => (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/>
    <polyline points="7 10 12 15 17 10"/>
    <line x1="12" y1="15" x2="12" y2="3"/>
  </svg>
);
const PackageIcon = () => (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <line x1="16.5" y1="9.4" x2="7.5" y2="4.21"/>
    <path d="M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z"/>
    <polyline points="3.27 6.96 12 12.01 20.73 6.96"/>
    <line x1="12" y1="22.08" x2="12" y2="12"/>
  </svg>
);
const StopIcon = () => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor">
    <rect x="4" y="4" width="16" height="16" rx="2"/>
  </svg>
);
const EmptyRunsIcon = () => (
  <svg width="32" height="32" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="3" width="18" height="18" rx="2"/>
    <line x1="3" y1="9" x2="21" y2="9"/>
    <line x1="9" y1="21" x2="9" y2="9"/>
  </svg>
);
const EmptyReportIcon = () => (
  <svg width="32" height="32" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="4 17 10 11 4 5"/>
    <line x1="12" y1="19" x2="20" y2="19"/>
  </svg>
);

/* ── Status badge ── */
function Badge({ status }) {
  return (
    <span className={`badge badge-${status || "unknown"}`}>
      {status || "unknown"}
    </span>
  );
}

/* ── Live Elapsed Timer ── */
function ElapsedTimer({ startedAt }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!startedAt) return;
    const start = new Date(startedAt).getTime();
    const id = setInterval(() => {
      setElapsed(Math.floor((Date.now() - start) / 1000));
    }, 1000);
    return () => clearInterval(id);
  }, [startedAt]);
  if (elapsed === 0) return null;
  const m = Math.floor(elapsed / 60);
  const s = elapsed % 60;
  return (
    <span className="elapsed-timer">
      ⏱ {m > 0 ? `${m}m ` : ""}{s}s elapsed
    </span>
  );
}

/* ═══════════════════════════════
   MAIN APP
   ═══════════════════════════════ */
export default function App() {
  const [health,       setHealth]       = useState("checking");
  const [tests,        setTests]        = useState([]);
  const [runs,         setRuns]         = useState([]);
  const [selectedRun,  setSelectedRun]  = useState(null);
  const [report,       setReport]       = useState(null);
  const [confirmed,    setConfirmed]    = useState(false);
  const [busyTest,     setBusyTest]     = useState(null);
  const [error,        setError]        = useState("");
  const [activeTab,    setActiveTab]    = useState("tests"); // "tests" | "dashboard"
  const [queueDepth,   setQueueDepth]   = useState(0);

  /* ── PDF export state ── */
  const [selectedForExport, setSelectedForExport] = useState(new Set());
  const [reportCache,       setReportCache]       = useState({});
  const [exporting,         setExporting]         = useState(false);

  /* ── Live log streaming state ── */
  const [liveLines,    setLiveLines]    = useState([]);
  const [streamDone,   setStreamDone]   = useState(false);
  const wsCloseRef = useRef(null);
  const terminalRef = useRef(null);

  /* ── Cancelling state ── */
  const [cancelling, setCancelling] = useState(false);

  /* ── Data loading ── */
  async function loadDashboard() {
    try {
      const [healthData, testsData, runsData] = await Promise.all([
        api.health(),
        api.tests(),
        api.testRuns(),
      ]);
      setHealth(healthData.status);
      setTests(testsData.tests || []);
      setQueueDepth(testsData.queue_depth || 0);
      setRuns(runsData);
      setError("");
    } catch (err) {
      setHealth("offline");
      setError(err.message);
    }
  }

  useEffect(() => {
    loadDashboard();
    const id = window.setInterval(loadDashboard, 5000);
    return () => window.clearInterval(id);
  }, []);

  /* ── Auto-scroll terminal to bottom ── */
  useEffect(() => {
    if (terminalRef.current) {
      terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
    }
  }, [liveLines]);

  /* ── Close WS when switching runs ── */
  function closeStream() {
    if (wsCloseRef.current) {
      wsCloseRef.current();
      wsCloseRef.current = null;
    }
  }

  /* ── Poll selected run (for status/report when WS not streaming) ── */
  useEffect(() => {
    if (!selectedRun) return;
    if (selectedRun.status === "passed" || selectedRun.status === "failed") return;
    const id = window.setInterval(async () => {
      try {
        const run = await api.testRun(selectedRun.id);
        setSelectedRun(run);
        if (run.status === "passed" || run.status === "failed") {
          const rep = await api.report(run.id);
          setReport(rep);
          setReportCache(prev => ({ ...prev, [run.id]: rep }));
          setBusyTest(null);
        }
      } catch (err) {
        setError(err.message);
      }
    }, 3000);
    return () => window.clearInterval(id);
  }, [selectedRun?.id, selectedRun?.status]);

  /* ── Start WebSocket stream for a run ── */
  function startStream(runId) {
    closeStream();
    setLiveLines([]);
    setStreamDone(false);
    const close = streamRunLogs(runId, {
      onLine: (line) => setLiveLines(prev => [...prev, line]),
      onDone: async (status) => {
        setStreamDone(true);
        setBusyTest(null);
        // Fetch final run + report
        try {
          const run = await api.testRun(runId);
          setSelectedRun(run);
          if (run.status === "passed" || run.status === "failed") {
            const rep = await api.report(runId);
            setReport(rep);
            setReportCache(prev => ({ ...prev, [runId]: rep }));
          }
          await loadDashboard();
        } catch {}
      },
    });
    wsCloseRef.current = close;
  }

  /* ── Start test ── */
  async function startTest(testName) {
    if (!confirmed) {
      setError("Check the confirmation box before running a test.");
      return;
    }
    try {
      setError("");
      setBusyTest(testName);
      const started = await api.runTest(testName);
      const run     = await api.testRun(started.run_id);
      setSelectedRun(run);
      setReport(null);
      startStream(started.run_id);
      await loadDashboard();
    } catch (err) {
      setBusyTest(null);
      setError(err.message);
    }
  }

  /* ── Cancel running test ── */
  async function handleCancel() {
    if (!selectedRun || cancelling) return;
    setCancelling(true);
    try {
      await api.cancelRun(selectedRun.id);
      closeStream();
      const run = await api.testRun(selectedRun.id);
      setSelectedRun(run);
      setBusyTest(null);
      await loadDashboard();
    } catch (err) {
      setError("Cancel failed: " + err.message);
    } finally {
      setCancelling(false);
    }
  }

  /* ── Open run from history ── */
  async function openRun(run) {
    closeStream();
    setSelectedRun(run);
    setReport(null);
    setLiveLines([]);
    setStreamDone(false);
    try {
      const current = await api.testRun(run.id);
      setSelectedRun(current);
      if (current.status === "passed" || current.status === "failed") {
        const rep = await api.report(run.id);
        setReport(rep);
        setReportCache(prev => ({ ...prev, [run.id]: rep }));
      }
    } catch (err) {
      setError(err.message);
    }
  }

  /* ── Toggle run selection for bulk export ── */
  function toggleSelect(e, runId) {
    e.stopPropagation();
    setSelectedForExport(prev => {
      const next = new Set(prev);
      if (next.has(runId)) next.delete(runId);
      else next.add(runId);
      return next;
    });
  }

  async function fetchReportCached(run) {
    if (reportCache[run.id]) return reportCache[run.id];
    if (run.status !== "passed" && run.status !== "failed") return null;
    try {
      const rep = await api.report(run.id);
      setReportCache(prev => ({ ...prev, [run.id]: rep }));
      return rep;
    } catch { return null; }
  }

  async function handleSingleExport() {
    if (!selectedRun) return;
    setExporting(true);
    try {
      const rep = report || await fetchReportCached(selectedRun);
      exportSinglePDF(selectedRun, rep);
    } catch (err) {
      setError("PDF export failed: " + err.message);
    } finally { setExporting(false); }
  }

  async function handleBulkExport() {
    if (!selectedForExport.size) return;
    setExporting(true);
    try {
      const items = [];
      for (const runId of selectedForExport) {
        const run = runs.find(r => r.id === runId);
        if (!run) continue;
        const rep = await fetchReportCached(run);
        items.push({ run, report: rep });
      }
      exportBulkPDF(items);
      setSelectedForExport(new Set());
    } catch (err) {
      setError("Bulk PDF export failed: " + err.message);
    } finally { setExporting(false); }
  }

  /* ── Last run per test (for sidebar badge) ── */
  const lastRunPerTest = {};
  for (const run of [...runs].reverse()) {
    lastRunPerTest[run.test_name] = run;
  }

  function getRunDisabledReason(key) {
    if (!confirmed)        return "Check the confirmation checkbox first";
    if (health !== "ok")   return `API is ${health} — wait for backend`;
    if (busyTest === key)  return "This test is already starting…";
    return null;
  }
  const exportCount = selectedForExport.size;

  /* ── Determine terminal content ── */
  const isRunning = selectedRun?.status === "running" || selectedRun?.status === "queued";
  const terminalContent = liveLines.length > 0
    ? liveLines.join("\n")
    : (report?.output || selectedRun?.output || (isRunning ? "⟳  Connecting to live log stream…" : "⟳  Waiting for output…"));

  return (
    <div className="app">

      {/* ════════════════════════
          SIDEBAR
          ════════════════════════ */}
      <aside className="sidebar">

        {/* Brand */}
        <div className="sidebar-brand">
          <div className="brand-mark" style={{ color: "#000" }}>
            <ShieldIcon />
          </div>
          <span className="brand-text">CloudSentinel</span>
        </div>

        {/* API health */}
        <div className="sidebar-status">
          <div className="status-row">
            <span className={`dot dot-${health}`} />
            API&nbsp;&middot;&nbsp;{health}
            {queueDepth > 0 && (
              <span className="queue-badge" title={`${queueDepth} test(s) queued`}>
                +{queueDepth} queued
              </span>
            )}
          </div>
        </div>

        {/* Tab nav */}
        <div className="sidebar-tabs">
          <button
            className={`sidebar-tab ${activeTab === "tests" ? "active" : ""}`}
            onClick={() => setActiveTab("tests")}
          >Tests</button>
          <button
            className={`sidebar-tab ${activeTab === "dashboard" ? "active" : ""}`}
            onClick={() => setActiveTab("dashboard")}
          >Dashboard</button>
        </div>

        {/* Tests nav */}
        <div className="sidebar-section">
          <p className="sidebar-section-label">Tests</p>

          {tests.length === 0 && (
            <div style={{ padding: "12px 8px", color: "var(--fg-3)", fontSize: 11 }}>
              Loading tests…
            </div>
          )}

          {tests.map((key) => {
            const isBusy    = busyTest === key;
            const lastRun   = lastRunPerTest[key];
            return (
              <div className={`test-nav-item${isBusy ? " is-running" : ""}`} key={key}>
                <div className="test-nav-left">
                  <span className="test-nav-name">{readableName(key)}</span>
                  <span className="test-nav-id">{key}</span>
                  {/* Last run badge */}
                  {lastRun && (
                    <span className={`last-run-badge last-run-${lastRun.status}`}>
                      {lastRun.status === "passed" ? "✓" : lastRun.status === "failed" ? "✗" : "…"} last
                    </span>
                  )}
                </div>
                {(() => {
                  const reason = getRunDisabledReason(key);
                  return (
                    <button
                      className={`run-btn${isBusy ? " busy" : ""}${reason ? " run-btn--locked" : ""}`}
                      disabled={!!reason}
                      title={reason || "Run this test"}
                      onClick={() => startTest(key)}
                    >
                      {isBusy ? "…" : reason && !isBusy ? "🔒" : "Run"}
                    </button>
                  );
                })()}
              </div>
            );
          })}
        </div>

        {/* Confirm footer */}
        <div className="sidebar-footer">
          <label className={`confirm-row${confirmed ? " confirmed" : ""}`} htmlFor="confirm">
            <input
              id="confirm"
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            <span className="confirm-label">
              I understand this modifies live AWS infrastructure
            </span>
          </label>
          <p className={`unlock-hint${confirmed ? " unlock-hint--ok" : ""}`}>
            {confirmed ? "✓ Run buttons are unlocked" : "↑ Check above to unlock Run buttons"}
          </p>
        </div>

      </aside>

      {/* ════════════════════════
          MAIN CONTENT
          ════════════════════════ */}
      <main className="main">

        {/* Top bar */}
        <div className="main-topbar">
          <div className="breadcrumb">
            <span>CloudSentinel</span>
            <span className="breadcrumb-sep">/</span>
            <span className="breadcrumb-active">
              {activeTab === "dashboard" ? "Dashboard Overview" : "Reliability Tests"}
            </span>
          </div>
          <div className="topbar-actions">
            {/* Tab buttons in topbar */}
            <div className="topbar-tabs">
              <button
                className={`topbar-tab-btn ${activeTab === "tests" ? "active" : ""}`}
                onClick={() => setActiveTab("tests")}
              >Tests</button>
              <button
                className={`topbar-tab-btn ${activeTab === "dashboard" ? "active" : ""}`}
                onClick={() => setActiveTab("dashboard")}
              >📊 Dashboard</button>
            </div>
            <button className="icon-btn" onClick={loadDashboard}>
              <RefreshIcon />
              Refresh
            </button>
          </div>
        </div>

        {/* Error banner */}
        {error && (
          <div className="error-banner">
            <WarnIcon />
            {error}
          </div>
        )}

        {/* ── Dashboard Tab ── */}
        {activeTab === "dashboard" && (
          <div className="dashboard-container">
            <Dashboard runs={runs} />
          </div>
        )}

        {/* ── Tests Tab ── */}
        {activeTab === "tests" && (
          <div className="workspace">

            {/* ── Run History Panel ── */}
            <div className="panel">
              <div className="panel-head">
                <span className="panel-title">Run History</span>
                <div className="panel-head-right">
                  {exportCount > 0 && (
                    <button
                      className="export-bulk-btn"
                      onClick={handleBulkExport}
                      disabled={exporting}
                      title={`Export ${exportCount} selected run${exportCount > 1 ? "s" : ""} as one PDF`}
                    >
                      {exporting ? <span className="spinner" /> : <PackageIcon />}
                      {exporting ? "Generating…" : `Export ${exportCount} PDF`}
                    </button>
                  )}
                  {runs.length > 0 && (
                    <span className="panel-count">{runs.length}</span>
                  )}
                </div>
              </div>

              {runs.length > 0 && (
                <div className="selection-hint">
                  <span>Check runs to export multiple as one PDF</span>
                  {exportCount > 0 && (
                    <button className="clear-selection-btn" onClick={() => setSelectedForExport(new Set())}>
                      Clear
                    </button>
                  )}
                </div>
              )}

              <div className="panel-body">
                {runs.length === 0 ? (
                  <div className="empty">
                    <EmptyRunsIcon />
                    No test runs yet
                  </div>
                ) : (
                  runs.map((run) => {
                    const isActive  = selectedRun?.id === run.id;
                    const isChecked = selectedForExport.has(run.id);
                    return (
                      <button
                        key={run.id}
                        className={["run-item", isActive ? "active" : "", isChecked ? "checked" : ""].join(" ").trim()}
                        onClick={() => openRun(run)}
                      >
                        <span
                          className={`run-checkbox${isChecked ? " run-checkbox--on" : ""}`}
                          role="checkbox"
                          aria-checked={isChecked}
                          aria-label={`Select ${readableName(run.test_name)} for export`}
                          onClick={(e) => toggleSelect(e, run.id)}
                        >
                          {isChecked && (
                            <svg width="8" height="8" viewBox="0 0 10 10" fill="none">
                              <polyline points="1.5,5 4,7.5 8.5,2.5"
                                stroke="currentColor" strokeWidth="1.8"
                                strokeLinecap="round" strokeLinejoin="round"/>
                            </svg>
                          )}
                        </span>
                        <div className="run-item-text">
                          <span className="run-item-name">{readableName(run.test_name)}</span>
                          <span className="run-item-time">
                            {new Date(run.created_at).toLocaleString()}
                            {run.duration_seconds != null && (
                              <span className="run-duration-tag"> · {formatDuration(run.duration_seconds)}</span>
                            )}
                          </span>
                        </div>
                        <Badge status={run.status} />
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* ── Live Report Panel ── */}
            <div className="panel">
              <div className="panel-head">
                <span className="panel-title">Live Report</span>
                <div className="panel-head-right">
                  {/* Cancel button — only when active run is running/queued */}
                  {selectedRun && (selectedRun.status === "running" || selectedRun.status === "queued") && (
                    <button
                      className="cancel-run-btn"
                      onClick={handleCancel}
                      disabled={cancelling}
                      title="Cancel this test run"
                    >
                      <StopIcon />
                      {cancelling ? "Cancelling…" : "Cancel Run"}
                    </button>
                  )}
                  {selectedRun && (selectedRun.status === "passed" || selectedRun.status === "failed") && (
                    <button
                      className="export-single-btn"
                      onClick={handleSingleExport}
                      disabled={exporting}
                      title="Download this run as PDF"
                    >
                      {exporting ? <span className="spinner" /> : <DownloadIcon />}
                      {exporting ? "Generating…" : "Download PDF"}
                    </button>
                  )}
                  {selectedRun && <Badge status={selectedRun.status} />}
                </div>
              </div>

              {!selectedRun ? (
                <div className="empty" style={{ flex: 1 }}>
                  <EmptyReportIcon />
                  Select a run from history<br />or start a new test
                </div>
              ) : (
                <div className="report-body">

                  {/* Hero */}
                  <div className="report-hero">
                    <div>
                      <div className="report-name">{readableName(selectedRun.test_name)}</div>
                      <div className="report-id">run/{selectedRun.id}</div>
                    </div>
                  </div>

                  {/* Meta */}
                  <div className="report-meta-row">
                    <div className="meta-item">
                      <span className="meta-label">Test</span>
                      <span className="meta-value">{selectedRun.test_name}</span>
                    </div>
                    <div className="meta-item">
                      <span className="meta-label">Started</span>
                      <span className="meta-value">
                        {new Date(selectedRun.created_at).toLocaleTimeString()}
                      </span>
                    </div>
                    <div className="meta-item">
                      <span className="meta-label">Status</span>
                      <span className="meta-value">{selectedRun.status}</span>
                    </div>
                    {(report?.duration || selectedRun.duration_seconds != null) && (
                      <div className="meta-item">
                        <span className="meta-label">Duration</span>
                        <span className="meta-value">
                          {report?.duration || formatDuration(selectedRun.duration_seconds)}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Elapsed timer while running */}
                  {isRunning && selectedRun.started_at && (
                    <ElapsedTimer startedAt={selectedRun.started_at} />
                  )}

                  {/* Summary */}
                  {(report?.summary || selectedRun.summary) && (
                    <>
                      <div className="section-divider" />
                      <div>
                        <p className="section-sub-label">Summary</p>
                        <p className="report-summary-text">
                          {report?.summary || selectedRun.summary}
                        </p>
                      </div>
                    </>
                  )}

                  {/* Recommendation */}
                  {report?.recommendation && (
                    <div className="recommendation-block">
                      <div className="recommendation-bar" />
                      <div>
                        <p className="recommendation-text">
                          {report.recommendation.split("\n").map((line, i) => (
                            <span key={i}>{line}{i < report.recommendation.split("\n").length - 1 && <br />}</span>
                          ))}
                        </p>
                        {/* Source insight tags */}
                        {report.recommendation_sources && report.recommendation_sources.length > 0 && (
                          <div className="rec-insights">
                            {report.recommendation_sources.map((src) => (
                              <span key={src} className={`rec-insight-tag rec-insight-tag--${
                                src === "output-analysis" ? "output"
                                : src === "duration-trend" ? "duration"
                                : src === "failure-streak" ? "streak"
                                : "trend"
                              }`}>
                                {src === "base" ? "📋 Base" 
                                : src === "output-analysis" ? "🔍 Output Parsed"
                                : src === "duration-trend" ? "⏳ Duration Trend"
                                : src === "failure-streak" ? "🔥 Streak Alert"
                                : src}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="section-divider" />

                  {/* Terminal output */}
                  <div>
                    <div className="section-sub-label-row">
                      <p className="section-sub-label">Output</p>
                      {isRunning && liveLines.length > 0 && (
                        <span className="live-badge">● LIVE</span>
                      )}
                    </div>
                    <pre className="terminal" ref={terminalRef}>
                      <div className="terminal-header">
                        <span className="terminal-dot td-red" />
                        <span className="terminal-dot td-amber" />
                        <span className="terminal-dot td-green" />
                        <span className="terminal-title">cloudsentinel — output</span>
                      </div>
                      {terminalContent}
                    </pre>
                  </div>

                </div>
              )}
            </div>

          </div>
        )}

      </main>
    </div>
  );
}
