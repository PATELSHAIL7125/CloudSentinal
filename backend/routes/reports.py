"""Reliability report endpoints with smart dynamic recommendations.

Recommendations are built from multiple sources:
 1. Base per-test guidance (pass/fail context-aware defaults)
 2. Output-parsing: scans test output for keywords (timeout, access denied, etc.)
 3. Duration analysis: compares this run's duration to historical average
 4. Consecutive-failure detection: flags streak failures for urgency
"""

import re
from fastapi import APIRouter, HTTPException

from backend import models


router = APIRouter(tags=["reports"])

# ── Base recommendations (fallback / contextual defaults) ───────────────────

_BASE_RECOMMENDATIONS: dict[str, dict[str, str]] = {
    "stop-ec2": {
        "passed": "EC2 auto-replacement is healthy. ASG detected the stopped instance and launched a replacement within SLA.",
        "failed": "ASG did not replace the stopped instance in time. Check ASG health check grace period and instance health thresholds.",
    },
    "terminate-ec2": {
        "passed": "Desired capacity recovery is working correctly after hard termination.",
        "failed": "ASG failed to restore desired capacity. Verify Launch Template and ASG limits in the AWS Console.",
    },
    "detach-lb": {
        "passed": "ALB traffic failover is functioning. Detached targets are drained and remaining targets absorb traffic.",
        "failed": "Traffic failover stalled after target deregistration. Review ALB deregistration delay and health check interval.",
    },
    "reboot-ec2": {
        "passed": "Zero-downtime reboot confirmed. ALB health checks correctly routed traffic during the reboot window.",
        "failed": "ALB detected downtime during reboot. Consider tuning the health check healthy/unhealthy threshold counts.",
    },
    "scale-asg": {
        "passed": "ASG scale-down and auto-recovery verified. CloudWatch alarms triggered recovery as expected.",
        "failed": "Scale-down recovery failed. Check CloudWatch alarm thresholds, ASG minimum capacity, and scaling policies.",
    },
    "cpu-stress": {
        "passed": "CPU-triggered scale-out succeeded. SSM document executed, CloudWatch alarm fired, ASG expanded correctly.",
        "failed": "CPU stress did not trigger scale-out. Verify SSM document permissions, CloudWatch alarm threshold, and ASG scale-out policy.",
    },
    "sg-block": {
        "passed": "Security group isolation worked. ALB correctly evicted the blocked target and rerouted traffic.",
        "failed": "ALB did not evict the isolated target within expected time. Review ALB health check settings and security group rules.",
    },
    "az-failover": {
        "passed": "Cross-AZ failover succeeded. Traffic was rerouted to healthy AZs without sustained downtime.",
        "failed": "AZ failover simulation detected service impact. Ensure multi-AZ ASG configuration and ALB cross-zone load balancing is enabled.",
    },
    "latency-inject": {
        "passed": "ALB timeout handling is correct. Latency injection did not cause unacceptable error rates.",
        "failed": "Network latency caused request failures. Consider reducing ALB idle timeout or adding retry logic to your application.",
    },
    "dns-failover": {
        "passed": "Route 53 health check failover completed within acceptable TTL window.",
        "failed": "DNS failover took longer than expected. Review Route 53 health check interval, failure threshold, and record TTL.",
    },
    "memory-pressure": {
        "passed": "Memory-triggered scale-out succeeded. CloudWatch memory alarm fired and ASG expanded correctly.",
        "failed": "Memory pressure did not trigger auto-scaling. Verify CloudWatch memory metrics are published via CloudWatch Agent and alarm thresholds.",
    },
    "network-partition": {
        "passed": "ALB correctly drained the partitioned instance. iptables isolation was detected via health checks.",
        "failed": "ALB failed to drain the network-partitioned instance in time. Review ALB connection draining timeout and health check settings.",
    },
}

_DEFAULT = {
    "passed": "Reliability behavior met the configured test criteria.",
    "failed": "Review the test output and reduce recovery time before production use.",
}


# ── Output-pattern rules ───────────────────────────────────────────────────

_OUTPUT_PATTERNS: list[tuple[re.Pattern, str]] = [
    (re.compile(r"timeout|timed?\s*out|TimeoutError", re.I),
     "⏱ Output indicates a timeout — consider increasing health check grace periods or connection timeouts."),
    (re.compile(r"HealthCheck|health[_\s]?check", re.I),
     "🏥 Health check issues detected — verify check interval, threshold counts, and target health settings."),
    (re.compile(r"connection\s+refused|ECONNREFUSED|ConnectionRefusedError", re.I),
     "🔌 Connection refused detected — the target may not be listening; check that the service is running on the expected port."),
    (re.compile(r"capacity|InsufficientCapacity", re.I),
     "📦 Capacity issue flagged — review ASG min/max/desired values and ensure the instance type is available in the target AZ."),
    (re.compile(r"throttl|rate.?limit|TooManyRequests", re.I),
     "🛑 Throttling/rate-limit detected — add exponential backoff or request a limit increase for the affected API."),
    (re.compile(r"AccessDenied|UnauthorizedAccess|403|AuthorizationError", re.I),
     "🔒 Access denied error — check IAM policies, resource-based policies, and SCPs for the failing action."),
    (re.compile(r"NoSuchEntity|ResourceNotFoundException|Not\s*Found", re.I),
     "❓ Resource not found — the target resource may have been deleted or the ARN/name is incorrect."),
    (re.compile(r"iptables|network.?partition|packet\s+loss", re.I),
     "🌐 Network partition signals found — verify security group rules and NACLs are restored after the test."),
    (re.compile(r"OOM|OutOfMemory|MemoryError|memory.?pressure", re.I),
     "💾 Memory exhaustion detected — the instance may need a larger instance type or memory-optimized AMI."),
    (re.compile(r"SSM|SendCommand|RunCommand", re.I),
     "🔧 SSM command execution noted — ensure SSM Agent is running and the instance profile has AmazonSSMManagedInstanceCore."),
]


def _parse_output_insights(output: str) -> list[str]:
    """Scan test output for known patterns and return dynamic insight lines."""
    if not output:
        return []
    insights = []
    seen = set()
    for pattern, message in _OUTPUT_PATTERNS:
        if pattern.search(output) and message not in seen:
            insights.append(message)
            seen.add(message)
    return insights


def _get_duration_insight(run: dict, test_name: str) -> str | None:
    """Compare this run's duration to historical average for the same test."""
    current = run.get("duration_seconds")
    if current is None:
        return None

    # Fetch last 20 runs for this test to compute average
    all_runs = models.list_runs(limit=200)
    same_test = [
        r for r in all_runs
        if r["test_name"] == test_name
        and r.get("duration_seconds") is not None
        and r["id"] != run["id"]
    ]
    if len(same_test) < 2:
        return None

    avg = sum(r["duration_seconds"] for r in same_test) / len(same_test)
    if avg == 0:
        return None

    pct = ((current - avg) / avg) * 100
    if pct > 30:
        return f"⏳ This run took {current}s — {abs(round(pct))}% slower than the historical average ({round(avg)}s). Investigate potential degradation."
    elif pct < -30:
        return f"⚡ This run completed in {current}s — {abs(round(pct))}% faster than average ({round(avg)}s). Performance looks strong."
    return None


def _get_streak_insight(run: dict, test_name: str) -> str | None:
    """Check for consecutive failures of the same test."""
    all_runs = models.list_runs(limit=200)
    same_test = [
        r for r in all_runs
        if r["test_name"] == test_name
        and r["status"] in ("passed", "failed")
    ]

    # Count consecutive failures from most recent
    streak = 0
    for r in same_test:
        if r["status"] == "failed":
            streak += 1
        else:
            break

    if streak >= 3:
        return f"🔥 This test has failed {streak} consecutive times. Urgent investigation recommended — there may be a persistent infrastructure issue."
    return None


def _build_recommendation(run: dict) -> dict:
    """Build a smart, dynamic recommendation combining multiple analysis sources.

    Returns:
        dict with keys:
            - text: the full recommendation string
            - sources: list of source labels used (e.g., ["base", "output", "duration", "streak"])
    """
    test_name = run["test_name"]
    status = run["status"]
    result_key = "passed" if status == "passed" else "failed"

    sources = ["base"]
    parts = []

    # 1. Base recommendation
    per_test = _BASE_RECOMMENDATIONS.get(test_name, _DEFAULT)
    base = per_test.get(result_key, _DEFAULT[result_key])
    parts.append(base)

    # 2. Output-parsed insights
    output_insights = _parse_output_insights(run.get("output", ""))
    if output_insights:
        sources.append("output-analysis")
        parts.extend(output_insights)

    # 3. Duration insight
    dur_insight = _get_duration_insight(run, test_name)
    if dur_insight:
        sources.append("duration-trend")
        parts.append(dur_insight)

    # 4. Consecutive failure streak
    if status != "passed":
        streak_insight = _get_streak_insight(run, test_name)
        if streak_insight:
            sources.append("failure-streak")
            parts.append(streak_insight)

    return {
        "text": "\n".join(parts),
        "sources": sources,
    }


def _duration_label(run: dict) -> str | None:
    if run.get("duration_seconds") is not None:
        secs = int(run["duration_seconds"])
        if secs >= 60:
            return f"{secs // 60}m {secs % 60}s"
        return f"{secs}s"
    if run.get("started_at") and run.get("finished_at"):
        try:
            from datetime import datetime
            s = datetime.fromisoformat(run["started_at"])
            e = datetime.fromisoformat(run["finished_at"])
            secs = max(0, int((e - s).total_seconds()))
            if secs >= 60:
                return f"{secs // 60}m {secs % 60}s"
            return f"{secs}s"
        except Exception:
            pass
    return None


@router.get("/reports/{run_id}")
def get_report(run_id: str) -> dict:
    run = models.get_run(run_id)
    if not run:
        raise HTTPException(status_code=404, detail="Report not found.")

    rec = _build_recommendation(run)

    return {
        "run_id":               run["id"],
        "test_name":            run["test_name"],
        "result":               run["status"],
        "summary":              run["summary"],
        "started_at":           run["started_at"],
        "finished_at":          run["finished_at"],
        "duration":             _duration_label(run),
        "duration_seconds":     run.get("duration_seconds"),
        "recommendation":       rec["text"],
        "recommendation_sources": rec["sources"],
        "output":               run["output"],
    }
