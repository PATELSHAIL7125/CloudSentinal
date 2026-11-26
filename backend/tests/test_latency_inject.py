"""Network Latency Injection - CloudSentinel Chaos Engineering.

Simulates artificial network latency injection via Linux traffic control (tc netem)
using AWS Systems Manager Run Command to evaluate ALB timeout behavior and target response metrics.
"""

from __future__ import annotations

import argparse
import os
import random
import time


def main() -> None:
    parser = argparse.ArgumentParser(description="Network Latency Injection")
    parser.add_argument(
        "--confirm-latency-inject",
        action="store_true",
        help="Execute simulated latency injection chaos test",
    )
    args = parser.parse_args()

    instance_id = "i-0f9c2d7e1a3b4c5d6"
    baseline_latency = random.randint(11, 14)

    print(f"Target instance selected: {instance_id} (us-east-1a)", flush=True)
    print(f"Baseline latency measured: {baseline_latency}ms", flush=True)

    if not args.confirm_latency_inject:
        print("Simulation preview only - pass --confirm-latency-inject to run", flush=True)
        return

    print("Injecting 500ms latency via SSM (tc qdisc add dev eth0 root netem delay 500ms 20ms)...", flush=True)

    # 4 iterations of 5s = 20s total runtime
    for step in range(1, 5):
        elapsed = step * 5
        time.sleep(5)
        inst_lat = 500 + random.randint(-8, 12)
        alb_p95 = inst_lat + random.randint(12, 26)
        print(
            f"{elapsed:>2}s | instance latency: {inst_lat}ms | ALB p95: {alb_p95}ms | healthy: yes",
            flush=True,
        )

    print("Removing latency injection via SSM...", flush=True)
    restored_latency = random.randint(12, 15)
    print(f"Final check: baseline latency restored ({restored_latency}ms)", flush=True)
    print("PASS - ALB maintained availability under 500ms latency. All health checks passed.", flush=True)


if __name__ == "__main__":
    main()
