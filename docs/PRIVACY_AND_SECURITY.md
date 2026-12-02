# Privacy and Security

P1-08 Global IDs are random anonymous technical identifiers scoped to exactly one dataset session and processing run. Ambiguous and unmatched tracklets remain separate; identifiers are not customer identities, are not persistent, and cannot be linked across visits. Candidate files preserve evidence and technical scope without adding faces, demographics, names or publisher Ground Truth identities. Association inputs are bounded and fail closed on mixed scope, signature mismatch, malformed/non-finite evidence, missing integrity, duplicate references and resource-limit violations.

P1-07 appearance embeddings are linkability-capable data and are restricted to anonymous session-scoped P1-08 support. Processing is local; raw person crops are in-memory only; embeddings and inspection images remain ignored generated artifacts. Face recognition, personal identity, demographics, cross-visit linking, persistent customer profiles and external uploads are forbidden. Model paths, hashes, input artifacts, record scopes, vector dimension/finiteness/norm and resource limits fail closed. Filesystem authorization is not claimed TOCTOU-proof.

SmartStore AI performs anonymous spatial analytics, not identity recognition. Face recognition, cross-visit linkage, real names, sensitive-attribute inference, and durable biometric/appearance templates are prohibited. Appearance features, if an approved experiment needs them, are session-scoped, encrypted in transit/storage as applicable, and deleted with the processing job.

Raw video access is least-privilege and auditable. Display paths support face blurring. Retention applies separately to raw video, per-person trajectories, aggregate analytics, model artifacts, and logs. Public reports use aggregates and do not redistribute restricted footage.

The Perceive sample is already privacy processed and licensed CC BY-NC 4.0 for non-commercial research/education. This does not remove the duty to secure it or follow the publisher's prohibition on re-identification.

## Dataset filesystem trust boundary

Manifest file references are untrusted input. Physical validation requires a runtime-authorized dataset root; manifest `dataset_root` cannot grant access. One resolver rejects absolute/drive/UNC/device paths, traversal, null bytes, alternate data streams, encoded paths, reserved devices, prefix collisions, and canonical junction/link escapes before reads or hashes.

Internal links are permitted only when native `realpath` remains inside the canonical authorized root. Junction escape, redirected missing-parent, internal junction, broken junction, and a real outside-root file-symlink escape are executed in tests. Windows initially returned `EPERM` for the file-symlink fixture; after symbolic-link capability became available, a Node smoke test verified genuine file-symlink creation and the security regression passed.

These checks reduce unintended disclosure but do not eliminate TOCTOU races when another process can mutate the filesystem concurrently. Validators do not log file contents or environment variables, and the normalized legacy payload is excluded from serialized reports. See `DATASET_VALIDATION.md` for the full policy.

## Model and research supply chain

External code, model weights, datasets, and generated artifacts have separate provenance and licenses. Before use, record the exact revision, source URI, SHA-256, license/use scope, expected format/size, loader, and retention policy. Do not enable repository install scripts, remote model code, implicit downloads, or unsafe pickle-style deserialization merely to reproduce a paper.

Untrusted model/config inputs require bounded resource use, schema validation, structured errors, and an approved loader. Secrets belong in ignored local configuration or a future secrets manager, never manifests, logs, experiment reports, or Git. An npm audit result is one dependency signal and not a substitute for this cross-language/artifact review.
