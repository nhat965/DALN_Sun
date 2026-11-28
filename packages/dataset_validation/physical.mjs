import crypto from "node:crypto";
import fs from "node:fs";
import { issue, SEVERITY } from "./report.mjs";
import {
  prepareAuthorizedDatasetRoot,
  resolveSecureAssetPath,
  SecurePathError
} from "./secure_path.mjs";

export function sha256FileStreaming(filePath, chunkSize = 1024 * 1024) {
  const hash = crypto.createHash("sha256");
  const buffer = Buffer.allocUnsafe(chunkSize);
  const descriptor = fs.openSync(filePath, "r");
  try {
    let bytesRead;
    do {
      bytesRead = fs.readSync(descriptor, buffer, 0, buffer.length, null);
      if (bytesRead > 0) hash.update(buffer.subarray(0, bytesRead));
    } while (bytesRead > 0);
  } finally {
    fs.closeSync(descriptor);
  }
  return hash.digest("hex");
}

function pathFailure(asset, index, error) {
  return issue({
    code: error instanceof SecurePathError ? error.code : "PATH_RESOLUTION_ERROR",
    severity: SEVERITY.FAIL,
    layer: "physical",
    entityType: "asset",
    entityId: asset.asset_id,
    jsonPath: `/assets/${index}/relative_path`,
    message: error.message,
    remediation: "Use a safe relative path inside the explicitly authorized dataset root."
  });
}

export function validatePhysicalAssets(document, {
  workspaceRoot,
  authorizedRoot,
  hashFile = sha256FileStreaming,
  resolver = resolveSecureAssetPath
}) {
  const issues = [];
  const assetResults = [];
  let root;
  try {
    root = prepareAuthorizedDatasetRoot({
      workspaceRoot,
      authorizedRoot,
      manifestDatasetRoot: document.dataset_root
    });
  } catch (error) {
    issues.push(issue({
      code: error instanceof SecurePathError ? error.code : "AUTHORIZED_ROOT_ERROR",
      severity: SEVERITY.BLOCKED,
      layer: "physical",
      entityType: "dataset",
      entityId: document.dataset.dataset_id,
      jsonPath: "/dataset_root",
      message: error.message,
      remediation: "Provide an existing trusted root explicitly and ensure the manifest root matches it exactly."
    }));
    return { issues, assets: assetResults };
  }

  document.assets.forEach((asset, index) => {
    let resolved;
    try {
      resolved = resolver({ canonicalRoot: root.canonicalRoot, relativePath: asset.relative_path });
    } catch (error) {
      issues.push(pathFailure(asset, index, error));
      assetResults.push({ asset_id: asset.asset_id, status: "FAIL", evaluated: false });
      return;
    }

    if (asset.availability_status === "not_acquired" || asset.availability_status === "unavailable") {
      issues.push(issue({
        code: "ASSET_NOT_ACQUIRED",
        severity: SEVERITY.BLOCKED,
        layer: "physical",
        entityType: "asset",
        entityId: asset.asset_id,
        jsonPath: `/assets/${index}/availability_status`,
        message: `Asset is declared '${asset.availability_status}' and physical readiness cannot pass.`,
        remediation: "Acquire the approved asset without fabricating or substituting data."
      }));
      assetResults.push({ asset_id: asset.asset_id, status: "BLOCKED", evaluated: false });
      return;
    }
    if (!resolved.exists) {
      issues.push(issue({
        code: "ASSET_MISSING",
        severity: SEVERITY.FAIL,
        layer: "physical",
        entityType: "asset",
        entityId: asset.asset_id,
        jsonPath: `/assets/${index}/relative_path`,
        message: "Asset does not exist inside the authorized dataset root.",
        remediation: "Acquire the exact approved asset or mark it not_acquired."
      }));
      assetResults.push({ asset_id: asset.asset_id, status: "FAIL", evaluated: true });
      return;
    }

    let stat;
    try {
      stat = fs.statSync(resolved.canonicalPath);
      if (!stat.isFile()) {
        issues.push(issue({
          code: "ASSET_NOT_REGULAR_FILE",
          severity: SEVERITY.FAIL,
          layer: "physical",
          entityType: "asset",
          entityId: asset.asset_id,
          jsonPath: `/assets/${index}/relative_path`,
          message: "Asset resolves to a directory or non-regular file.",
          remediation: "Reference a readable regular file."
        }));
        assetResults.push({ asset_id: asset.asset_id, status: "FAIL", evaluated: true });
        return;
      }
      fs.accessSync(resolved.canonicalPath, fs.constants.R_OK);
    } catch (error) {
      issues.push(issue({
        code: "ASSET_UNREADABLE",
        severity: SEVERITY.FAIL,
        layer: "physical",
        entityType: "asset",
        entityId: asset.asset_id,
        jsonPath: `/assets/${index}/relative_path`,
        message: "Asset is not readable as a regular file.",
        remediation: "Correct filesystem permissions without weakening root containment."
      }));
      assetResults.push({ asset_id: asset.asset_id, status: "FAIL", evaluated: true });
      return;
    }

    let failed = false;
    if (asset.file_size_bytes !== undefined && stat.size !== asset.file_size_bytes) {
      failed = true;
      issues.push(issue({
        code: "ASSET_SIZE_MISMATCH",
        severity: SEVERITY.FAIL,
        layer: "physical",
        entityType: "asset",
        entityId: asset.asset_id,
        jsonPath: `/assets/${index}/file_size_bytes`,
        message: `Observed ${stat.size} bytes, declared ${asset.file_size_bytes}.`,
        remediation: "Verify acquisition provenance; do not update metadata merely to match an unexpected file."
      }));
    }
    let observedSha256 = null;
    if (asset.sha256) {
      try {
        observedSha256 = hashFile(resolved.canonicalPath);
      } catch {
        failed = true;
        issues.push(issue({
          code: "ASSET_HASH_UNREADABLE",
          severity: SEVERITY.FAIL,
          layer: "physical",
          entityType: "asset",
          entityId: asset.asset_id,
          jsonPath: `/assets/${index}/sha256`,
          message: "Asset could not be read while streaming SHA-256.",
          remediation: "Check file stability and readability inside the authorized root."
        }));
      }
      if (observedSha256 && observedSha256.toLowerCase() !== asset.sha256.toLowerCase()) {
        failed = true;
        issues.push(issue({
          code: "ASSET_CHECKSUM_MISMATCH",
          severity: SEVERITY.FAIL,
          layer: "physical",
          entityType: "asset",
          entityId: asset.asset_id,
          jsonPath: `/assets/${index}/sha256`,
          message: "Observed SHA-256 does not match the declared checksum.",
          remediation: "Reacquire or investigate the asset; never rewrite the expected checksum to hide a mismatch."
        }));
      }
    } else {
      issues.push(issue({
        code: "ASSET_CHECKSUM_NOT_PROVIDED",
        severity: SEVERITY.WARNING,
        layer: "physical",
        entityType: "asset",
        entityId: asset.asset_id,
        jsonPath: `/assets/${index}`,
        message: "No SHA-256 is declared; checksum integrity was not evaluated.",
        remediation: "Record a source-backed checksum when available."
      }));
    }
    assetResults.push({
      asset_id: asset.asset_id,
      status: failed ? "FAIL" : "PASS",
      evaluated: true,
      size_bytes: stat.size,
      checksum_evaluated: Boolean(asset.sha256),
      checksum_match: asset.sha256 ? observedSha256?.toLowerCase() === asset.sha256.toLowerCase() : null
    });
  });
  return { issues, assets: assetResults, canonicalRoot: root.canonicalRoot };
}
