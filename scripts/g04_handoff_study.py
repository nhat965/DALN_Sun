"""S02 · Tái dùng bộ phát lại S01 trong tiến trình riêng, giữ nguyên phép chấm."""
from pathlib import Path
import sys
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[1]


def main():
    sys.path[:0]=[str(ROOT/".tools"/s) for s in ("ss-cu121","ss-box-test")]
    from packages.identity import namespace_handoff
    from scripts import g04_restart_study as study
    from scripts.simulation.market_ai_release import sha
    original_policy=study.policy

    def policy():
        base=original_policy()
        return dict(base,protocol=4,adapter=sha(Path(__file__)),
                    originalSource=sha(Path(namespace_handoff.local_keys.__file__)),
                    licenseScope="research",namespace="no-recycling-within-epoch")

    # Chỉ thay thuật toán cấp bí danh và danh sách nhánh trong tiến trình CLI này.
    # Bộ sinh lỗi, khôi phục khóa, chấm và chính sách bảo vệ nhãn đều của S01.
    with (patch.object(study,"MODES",("off","strict","subset")),
          patch.object(study,"source_restart",namespace_handoff),
          patch.object(study,"policy",policy)):
        study.main()


if __name__=="__main__":
    main()
