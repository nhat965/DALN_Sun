import fs from "node:fs";
import path from "node:path";
import { validateManifestStructure } from "../dataset_manifest/index.mjs";
import { validatePhysicalAssets } from "./physical.mjs";
import { finalizeReport, issue, SEVERITY } from "./report.mjs";
import { validateManifestSemantics } from "./semantic.mjs";

export const VALIDATION_SCOPES = Object.freeze(["structural", "semantic", "physical", "full"]);

function structuralIssues(result) {
  return result.errors.map((error) => issue({
    code: `STRUCTURAL_${String(error.keyword).toUpperCase()}`,
    severity: SEVERITY.FAIL,
    layer: "structural",
    entityType: "manifest",
    jsonPath: error.instance_path || "",
    message: error.message ?? "Structural schema validation failed.",
    remediation: "Correct the manifest according to schema version 1.0.0."
  }));
}

export function validateDatasetDocument(document, {
  scope = "semantic",
  workspaceRoot = process.cwd(),
  authorizedRoot = null,
  manifestPath = null,
  profile = null,
  physicalOptions = {}
} = {}) {
  if (!VALIDATION_SCOPES.includes(scope)) throw new Error(`Unsupported validation scope: ${scope}`);
  const issues = [];
  const evaluated = { structural: true, semantic: false, physical: false };
  const structural = validateManifestStructure(document);
  issues.push(...structuralIssues(structural));
  if (!structural.ok) {
    return finalizeReport({
      scope,
      compatibility: structural.compatibility,
      manifestPath,
      issues,
      evaluated,
      normalized: structural.normalized
    });
  }

  if (scope !== "structural") {
    evaluated.semantic = true;
    const semantic = validateManifestSemantics(structural.normalized);
    issues.push(...semantic.issues);
  }

  const semanticFailed = issues.some((item) => item.layer === "semantic" && item.severity === SEVERITY.FAIL);
  if ((scope === "physical" || scope === "full") && !semanticFailed) {
    evaluated.physical = true;
    const physical = validatePhysicalAssets(structural.normalized, {
      workspaceRoot,
      authorizedRoot,
      ...physicalOptions
    });
    issues.push(...physical.issues);
    const physicalIncomplete = physical.issues.some((item) => [SEVERITY.FAIL, SEVERITY.BLOCKED].includes(item.severity));
    if (scope === "full" && profile && !physicalIncomplete) {
      const profileResult = profile(structural.normalized, { canonicalRoot: physical.canonicalRoot });
      issues.push(...profileResult.issues);
    }
    return finalizeReport({
      scope,
      compatibility: structural.compatibility,
      manifestPath,
      issues,
      evaluated,
      normalized: structural.normalized,
      assets: physical.assets
    });
  }

  return finalizeReport({
    scope,
    compatibility: structural.compatibility,
    manifestPath,
    issues,
    evaluated,
    normalized: structural.normalized
  });
}

export function loadAndValidateDataset(manifestPath, options = {}) {
  const absolutePath = path.resolve(options.workspaceRoot ?? process.cwd(), manifestPath);
  const document = JSON.parse(fs.readFileSync(absolutePath, "utf8"));
  return validateDatasetDocument(document, { ...options, manifestPath: absolutePath });
}
