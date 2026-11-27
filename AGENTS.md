# SmartStore AI agent instructions

## Ground truth and provenance

- Never combine video, calibration, annotations, or layouts from different sites.
- Label every asset as `real`, `reconstructed`, or `synthetic`.
- Never invent benchmark results or present unexecuted work as complete.
- Do not add face recognition, persistent identity, demographic inference, or cross-visit linking.

## Development workflow

- Read `docs/PROGRESS.md`, `docs/DECISIONS.md`, and the relevant manifest before changes.
- Phase 0 gates Phase 1. A dataset/site must pass the required consistency checks first.
- Keep large datasets, videos, weights, caches, and secrets out of Git.
- Prefer a tested vertical slice over empty modules.
- Update documentation and actual test evidence together with code.

## Quality gates

- Validate manifests and coordinate conventions before processing data.
- Run the smallest relevant test first, then the complete available test suite.
- Report missing tools, unavailable data, and unresolved assumptions explicitly.
