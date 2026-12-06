# RA02-12 historical PhysicalAI regression isolation

This check reruns two existing synthetic PhysicalAI detection suites. The input repository is fixed at commit `5e540d0f64fc740b13a512d5cc802ee29fa90fe8`. It is independent of RetailAction model or dataset evaluation.

The original test files use repository-local artifact authority and global disk-budget checks. Pytest's usual temporary directory falls outside that fixture policy. In the canonical checkout the global budget scan also encounters historical generated directories inaccessible from the test account. Each isolated run starts with a fresh original-project hierarchy and puts its Pytest base under that copy's `reports/generated`.

The runner copies clean tracked checkout bytes confirmed against the explicit Git checkpoint and records SHA-256 and Git blob ID for each. No raw dataset, model weights, ignored historical output, or caches are copied. The installed Ajv dependency closure is version-checked against the copied lockfile and copied without links. Original contracts, source, and tests are hashed before and after execution. Both test suites use the original fixture generators and unchanged validation and disk-budget code.

On Windows, the canonical embedded CPython configuration resolves `packages` relative to its installed executable, even if Node changes its current working directory. To keep the original Node test and subprocess entry point, the runner copies the verified embedded interpreter files into the temporary checkout. Its new local path configuration loads project modules from the isolated root and installed Pytest and NumPy from the read-only canonical site-packages. An import-origin check runs before each suite batch.

Reproduce from the workspace in PowerShell:

```powershell
& 'D:\Đồ án liên ngành\.tools\python-embed\python.exe' -B 'ra02-work/scripts/run_isolated_physicalai_regression.py' --canonical 'D:\Đồ án liên ngành' --revision '5e540d0f64fc740b13a512d5cc802ee29fa90fe8'
```

The runner creates a fresh UUID checkout at `ra02-work/reports/generated/regression-isolation` and stores checksums, TAP, JUnit XML, subprocess exit codes, and status under `reports/generated/ra-02-retailaction/EVIDENCE/regression-isolated-*`. Retain these generated run directories for audit. The first attempt under the restricted sandbox account recorded a native Node `EPERM` resolving the user-profile ancestor. Python independently passed all 76 cases in that attempt. The Windows host account can run the same command without that native path-resolution restriction. No ACL changes are needed.

An isolated result covers 82 existing synthetic cases only. Canonical project-wide acceptance requires the separately executed full canonical result. These fixtures yield no model, accuracy, or RetailAction benchmark claims.
