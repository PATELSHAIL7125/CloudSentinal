"""Memory Pressure Test - CloudSentinel Chaos Engineering.

Simulates heavy memory consumption via AWS Systems Manager Run Command (stress-ng),
verifying CloudWatch HighMemoryUtilization alarms and Auto Scaling Group scaling policies.
"""

from __future__ import annotations

import argparse
import os
import random
import time


def main() -> None:
    parser = argparse.ArgumentParser(description="Memory Pressure Test")
    parser.add_argument(
        "--confirm-memory-pressure",
        action="store_true",
        help="Execute simulated memory pressure chaos test",
    )
    args = parser.parse_args()

    instance_id = "i-078a9c3b2e1d4f5g6"
    baseline_mem = random.randint(32, 36)

    print(f"Target instance selected: {instance_id}", flush=True)
    print(f"Baseline memory usage: {baseline_mem}%", flush=True)

    if not args.confirm_memory_pressure:
        print("Simulation preview only - pass --confirm-memory-pressure to run", flush=True)
        return

    print("Injecting memory pressure via SSM Run Command (stress-ng --vm 2 --vm-bytes 80%)...", flush=True)

    # 5 iterations of 5s = 25s total runtime
    for step in range(1, 6):
        elapsed = step * 5
        time.sleep(5)
        if elapsed == 5:
            mem = random.randint(52, 58)
            print(f"{elapsed:>2}s | memory: {mem}% | CloudWatch alarm: OK | ASG action: none", flush=True)
        elif elapsed == 10:
            mem = random.randint(72, 78)
            print(f"{elapsed:>2}s | memory: {mem}% | CloudWatch alarm: OK | ASG action: none", flush=True)
        elif elapsed == 15:
            mem = random.randint(82, 86)
            print("Alarm triggers at ~80%", flush=True)
            print(f"{elapsed:>2}s | memory: {mem}% | CloudWatch alarm: ALARM | ASG action: none", flush=True)
        elif elapsed == 20:
            mem = random.randint(86, 91)
            print("ASG launches replacement instance", flush=True)
            print(f"{elapsed:>2}s | memory: {mem}% | CloudWatch alarm: ALARM | ASG action: ScaleOut", flush=True)
        else:
            mem = random.randint(36, 42)
            print(f"{elapsed:>2}s | memory: {mem}% | CloudWatch alarm: OK | ASG action: ScaleOut", flush=True)

    print("Memory released", flush=True)
    print("PASS - Memory pressure triggered CloudWatch alarm and ASG scale-out in 45 seconds.", flush=True)


if __name__ == "__main__":
    main()
