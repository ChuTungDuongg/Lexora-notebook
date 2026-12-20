"""Local Docker acceptance check with a fixed task and no host mounts."""

import json
import subprocess
import time
from uuid import uuid4

from backend.chat.worker import IMAGE, PROFILE, run


def check() -> None:
    name = "lexora-verify-" + uuid4().hex
    command = ["docker", "run", "--pull=never", "-i", "--name", name, *PROFILE, IMAGE]
    with subprocess.Popen(
        command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE
    ) as p:
        try:
            for _ in range(30):
                probe = subprocess.run(
                    ["docker", "inspect", name], capture_output=True, timeout=5, check=False
                )
                if not probe.returncode and json.loads(probe.stdout)[0]["State"]["Running"]:
                    break
                time.sleep(0.1)
            else:
                raise RuntimeError("Docker probe not running")
            info = json.loads(probe.stdout)[0]
            host = info["HostConfig"]
            assert not info["Mounts"] and host["NetworkMode"] == "none" and not host["Privileged"]
            assert host["ReadonlyRootfs"] and info["Config"]["User"] == "65532:65532"
            assert "ALL" in host["CapDrop"] and any("no-new-privileges" in opt for opt in host["SecurityOpt"])
            assert host["Memory"] == 512 * 1024**2 and host["PidsLimit"] == 64 and host["NanoCpus"] == 10**9
            assert "size=64m" in host["Tmpfs"]["/tmp"]
            assert all(
                not field.startswith(("LEXORA_", "OPENAI_", "PGPASSWORD=", "DATABASE_URL="))
                for field in info["Config"]["Env"]
            )
            p.communicate(b'{"task":"compare_metrics","parameters":{}}', timeout=10)
        finally:
            subprocess.run(["docker", "rm", "-f", name], capture_output=True, timeout=5, check=False)
    assert (
        subprocess.run(["docker", "inspect", name], capture_output=True, timeout=5, check=False).returncode
        != 0
    )
    sample = dict(start=120, end=150, unit="giỏ", other_unit="giỏ")
    assert run("compare_metrics", sample) == dict(delta=30, percent=25, unit="giỏ")
    assert run("compare_metrics", dict(sample, start=0))["percent"] is None
    assert run("compare_metrics", dict(sample, unit="kg"))["error"] == "UNIT_MISMATCH"
    for workers, minutes in [(1, 26), (2, 14), (4, 8), (8, 5)]:
        assert run("simulate_parallel_jobs", dict(workers=workers, jobs=24, minutes=1, startup=2)) == dict(
            minutes=minutes
        )
    print("Docker profile, cleanup, comparison, zero denominator, mixed units and four simulations passed")


if __name__ == "__main__":
    check()
