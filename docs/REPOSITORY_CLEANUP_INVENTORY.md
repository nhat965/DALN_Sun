# SmartStore Repository Cleanup Inventory

Cleanup profile: SAFE_PRESERVATION
Base branch: integration
Scope: tracked GitHub repository content only
Date: 2026-12-30

## Objective

Remove tracked cache, generated output and obvious repository junk while preserving source code, research code, manifests, contracts, tests, licenses, historical reports and provenance.

## Inspection result

The inventory inspected the repository tree, .gitignore, .gitattributes, reports/, datasets/, packages/, tests/ and the existing documentation index.

| Area | Result |
|---|---|
| datasets/raw/ | absent from Git and ignored |
| datasets/processed/ | absent from Git and ignored |
| reports/generated/ | absent from Git and ignored |
| model and checkpoint files | absent from Git and ignored |
| Node and Python caches | absent from Git and ignored |
| node_modules/, .venv/, .cache/, .codex/ | absent from Git and ignored |
| tracked report output | only reports/README.md |
| tracked source, contracts, manifests and tests | preserved |
| research-only packages and documentation | preserved for provenance and regression traceability |
| raw POS, inventory and PII | absent from Git |

## Cleanup actions

No tracked file met the safe deletion criteria. Therefore:

- deleted tracked cache files: 0
- deleted tracked generated reports: 0
- deleted source files: 0
- deleted dataset or evidence files: 0
- changed budget accounting: no
- changed evaluator or ground truth: no

The repository was already clean at the tracked-content level. This cleanup change standardizes the index and records the result so future maintainers do not delete research evidence under the label of cleanup.

## Preserved content

The following remain intentionally tracked:

- source packages and their tests
- versioned contracts and schemas
- source and dataset manifests
- license and provenance registers
- architecture and coordinate documentation
- RetailAction research packages and historical decision records
- replay and evaluation contracts
- reports/README.md, which defines the local-only report boundary

RetailAction research-only code is retained because historical reports, tests and decisions refer to it. Removing it requires a separate migration plan and an explicit deletion scope.

## Local cleanup commands

These commands may be run on a local clone after verifying the current branch:

~~~text
git status --short
git ls-files datasets/raw datasets/processed reports/generated
git ls-files | Select-String -Pattern "(^|/)(node_modules|.venv|.cache|.codex|dist|coverage)/|.(pt|pth|ckpt|onnx|safetensors)$"
npm run validate:manifests
npm run test:unit
npm run test:contracts
npm run frontend:build
~~~

The expected tracked-file output for the first two filters is empty.

## Future cleanup rule

A file may be deleted only when all conditions hold:

1. it is generated, cache-only or an exact duplicate
2. no receipt, test, manifest, license or source file references it
3. it is reproducible or independently backed up
4. deletion does not change a release contract
5. the cleanup PR records the path and reason

Never delete raw data, ground truth, calibration, checkpoints, sealed evidence or research source solely to reduce repository size.