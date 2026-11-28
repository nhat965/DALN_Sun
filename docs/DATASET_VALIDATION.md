# Dataset Validation

Status date: 2026-11-28. P0-04 implementation status: **PASS**. Windows initially denied creation of the file-symlink escape fixture with `EPERM`; after symbolic-link capability became available, the real file-symlink, junction, redirected-parent, lexical-path, physical-file, semantic, and full regression tests all executed successfully.

## Pipeline

Every manifest follows one ordered pipeline:

1. Load the requested manifest.
2. Normalize legacy `0.1.0` in memory when applicable.
3. Validate structure against the single Draft 2020-12 schema.
4. Validate IDs, references, ownership, asset types, site/revision relations, and cross-field metadata.
5. Establish an explicit authorized root and securely resolve every asset path.
6. Validate physical file readiness and optionally run an exact dataset-specific profile.
7. Return one structured report.

Structural failure prevents semantic and filesystem work. Semantic failure prevents physical access. `extensions.legacy_manifest` is retained for audit only and is never used to repair or override normalized fields.

Implementation modules are under `packages/dataset_validation/`: `semantic.mjs`, `secure_path.mjs`, `physical.mjs`, `report.mjs`, `pipeline.mjs`, and `profiles/perceive_site03.mjs`.

## Validation scopes

| Scope | Included work | Filesystem access |
|---|---|---|
| `structural` | Loading, normalization, JSON Schema | No asset access |
| `semantic` | Structural plus IDs, references, ownership and metadata relations | No asset access |
| `physical` | Structural, semantic, secure paths, existence/type/size/hash | Yes; authorized root required |
| `full` | Physical plus explicitly selected dataset-specific profile | Yes; authorized root required |

There is no silent downgrade. A missing authorized root blocks `physical`/`full`. Assets declared `not_acquired` remain structurally and semantically valid but make physical readiness `NOT READY`.

```powershell
# All tracked manifests, metadata only
npm run validate:manifests

# One manifest, human-readable semantic report
node scripts/validate_manifest_schema.mjs --scope semantic datasets/examples/synthetic-monocular.json

# Generic physical validation with an explicitly trusted root
node scripts/validate_manifest_schema.mjs --scope physical --dataset-root "D:\approved\dataset" "path\to\manifest.json"

# Reference Perceive profile; retained npm compatibility
npm run validate:dataset
```

Add `--json` for machine-readable output. CLI/configuration errors exit `2`. A requested scope containing `FAIL`, `BLOCKED`, or `NOT EVALUATED` exits `1`. `PASS` and `WARNING` exit `0`; warnings are preserved and never rewritten as verified evidence.

## Semantic identity and references

Asset, camera, sensor, stream, calibration, coordinate-system, ground-truth, and spatial-asset IDs are unique across their manifest namespace. Sensor IDs are manifest-global because schema `1.0.0` references sensors without a camera-qualified reference object. Duplicate detection occurs before lookup maps, preventing silent overwrite.

The validator checks:

- Stream → camera, owned sensor, and video asset.
- Sensor → calibration that owns the same camera/sensor pair.
- Calibration → camera, owned sensors, calibration asset, and coordinate system.
- Ground truth → annotation asset and coordinate system.
- Spatial asset → type-compatible CAD/floor-plan asset, coordinate system, exact site, and exact scene revision.
- Stereo configuration and optional explicit sensor regions.

Scene and dataset revisions use exact equality. Prefix, substring, and fuzzy matching are rejected. `unknown` revision creates a warning and never becomes verified. The Perceive profile records the explicit publisher mapping from testcase scene `site03_scene03` to scene asset key `site03_scene03_v1`; `site03_scene03_v10` is rejected by executed tests.

## Trust boundary and authorized root

The repository/workspace and the runtime-provided authorized dataset root are separate trusted inputs. `dataset_root` inside a manifest is untrusted metadata. It must resolve exactly to the explicit authorized root; it cannot grant access to itself or to a sibling/outside directory.

For an external authorized root, a native manifest uses `dataset_root: "."`; the actual root comes only from `--dataset-root` or trusted application configuration. The legacy Site03 command supplies its repository-relative root from the explicitly selected Perceive profile, never from a machine-specific `D:` path.

No validator searches a drive for missing assets.

## Secure path policy

One shared resolver rejects before file reads or hashing:

- POSIX, Windows, root-relative, UNC, and device-namespace absolute paths.
- Drive-relative paths such as `C:secret.txt`.
- `..` traversal using either slash style.
- Null bytes, alternate data streams, empty/dot components, reserved Windows device names, and trailing dot/space components.
- Percent-encoded paths; the validator performs no URL decoding or repeated decoding.
- Lexical prefix collisions such as `store` versus `store_backup`.

Containment uses `path.relative`, not string `startsWith`. Existing roots and paths are canonicalized with native `realpath`. Existing ancestors of missing assets are also canonicalized, so a missing filename below an outside-pointing junction is rejected before existence handling.

### Symlink and junction policy

Policy B is used: a symbolic link or junction is allowed only when its canonical target remains inside the canonical authorized root. Outside-pointing, broken, and redirected-parent paths are rejected. Executed Windows tests cover outside junctions, missing paths through a junction, internal junctions, and broken junctions.

Windows initially denied creation of a file symbolic link with `EPERM`. On 2026-11-28, a Node capability smoke test created a synthetic sentinel and an independent file symbolic link, verified `lstat().isSymbolicLink()`, followed it with native `realpath`, confirmed it was not a hard link or copy, and removed its temporary directory. The filesystem suite then created a real file symlink inside the authorized root to a target outside it and observed `PATH_REDIRECTION_ESCAPE`; 27 filesystem tests passed with no failures or skips.

This evidence is process- and environment-specific. A future run that cannot create the fixture may skip it, but that run cannot independently claim full P0-04 acceptance.

## Physical validation

Only security-approved paths reach physical checks. The validator distinguishes missing, unreadable, non-regular, size mismatch, checksum mismatch, checksum absent, and not-acquired assets. SHA-256 uses a bounded 1 MiB streaming buffer; videos are not loaded into memory for hashing.

Unsafe-path tests inject a hash spy and verify zero hash calls. Full video decoding is not part of P0-04.

The Perceive profile preserves the useful legacy checks: exact publisher scene mapping, source/scene camera membership and order, timestamp/FPS declarations, grid and ground-truth timebase, no Site03 CAD, MP4 `ftyp` header, embedded calibration camera ID, publisher-specific `polynomial<8>` models, and the audited baseline range. Those rules are not applied to other datasets.

## Metadata consistency

- Numeric and rational FPS are supported.
- Verified CFR metadata compares `frame_count / FPS` to duration with tolerance `max(0.05 seconds, one frame interval)`, accounting for timestamp/container boundary rounding.
- Unverified or incomplete metadata produces a warning instead of a false CFR conclusion; VFR is not rejected using a nominal FPS equation.
- Verified synchronization groups must use matching timestamp references.
- Monocular stream/sensor encoded resolutions must match when both are declared.
- Stereo packing is checked only when explicit regions exist; side-by-side layout is never assumed.
- Grid coverage must match floor extent within `max(1e-9, grid_resolution × 1e-6)` in declared units.
- Unknown coordinate units and calibration revisions remain warnings.

The validator does not normalize quaternions or infer quaternion order, handedness, camera projection, fisheye semantics, or native-to-encoded transforms.

## Report model

Each issue contains stable `code`, `severity`, `layer`, `entity_type`, optional `entity_id`, `json_path`, `message`, and remediation. Layer states are `PASS`, `WARNING`, `FAIL`, `BLOCKED`, and `NOT EVALUATED`. Validation status is distinct from dataset readiness (`READY`, `READY WITH WARNINGS`, `NOT READY`, or `NOT EVALUATED`).

Full normalized manifests are available to in-process callers but are non-enumerable and excluded from console/JSON reports, reducing accidental disclosure and report size.

## Threat model and residual risks

The implemented controls address malicious manifest paths, confused-deputy roots, lexical escapes, existing redirections, and unintended reads/hashes. They do not provide a race-free filesystem capability. An attacker able to mutate directories after validation could exploit a time-of-check/time-of-use race. The implementation also does not open files through an OS-level directory handle with no-follow semantics.

Remaining work:

- P0-05 preserves these focused P0-04 tests in the zero-skip `test:security` suite and adds isolated negative CLI, propagation, legacy/profile-boundary, ground-truth, and physical-state coverage. See `TESTING.md`.
- Full media decoding, calibration algorithms, and annotation adapters remain later tasks.
