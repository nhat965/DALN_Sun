## Objective

<!-- Link the GitHub issue and describe the intended outcome. -->

## Scope

- Changed packages and paths
- Contract or schema changes
- Runtime path impact
- Data and privacy impact

## Evidence

- Targeted commands
- Result and receipt path
- Checksum or manifest
- Remaining blockers

## Rollback

<!-- Describe how to restore the previous behavior or artifact state. -->

## Required checklist

- [ ] I followed `AGENTS.md`.
- [ ] I followed `docs/ARCHITECTURE_LOCK.md`.
- [ ] Existing contracts remain compatible or a new version is provided.
- [ ] No raw dataset, PII, secret, weight, checkpoint or large generated output was added to Git.
- [ ] No prediction was promoted to ground truth.
- [ ] No identity, face recognition, customer profiling or cross-visit linking was added.
- [ ] Targeted tests pass.
- [ ] Runtime changes include External Staging evidence.
- [ ] The documentation and receipt are updated with the implementation.
- [ ] Rollback is documented.
