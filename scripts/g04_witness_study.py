"""S08 · Dùng giao thức và bộ chấm S01 với bộ nối nguồn chọn tường minh."""
from pathlib import Path
import sys
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]


def main():
    sys.path[:0] = [str(ROOT/".tools"/d) for d in ("ss-cu121","ss-box-test")]
    from packages.identity import witness_handoff as candidate
    from scripts import g04_restart_study as study
    from scripts.simulation.market_ai_release import sha
    origin = study.policy

    def policy():
        return dict(origin(), protocol=8, adapter=sha(Path(__file__)),
                    originalSource=sha(Path(candidate.keys.__file__)),
                    subsetSource=sha(Path(candidate.base.__file__)),
                    licenseScope="research", namespace="no-recycling-within-epoch")

    with (patch.object(study,"MODES",("off","subset","witness")),
          patch.object(study,"source_restart",candidate),
          patch.object(study,"policy",policy)):
        study.main()


if __name__ == "__main__":
    main()
