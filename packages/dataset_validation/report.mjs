export const SEVERITY = Object.freeze({
  FAIL: "FAIL",
  BLOCKED: "BLOCKED",
  WARNING: "WARNING",
  NOT_EVALUATED: "NOT EVALUATED"
});

export function issue({
  code,
  severity,
  layer,
  entityType = null,
  entityId = null,
  jsonPath = "",
  message,
  remediation = null
}) {
  return {
    code,
    severity,
    layer,
    entity_type: entityType,
    entity_id: entityId,
    json_path: jsonPath,
    message,
    remediation
  };
}

export function layerStatus(issues, layer, evaluated) {
  if (!evaluated) return "NOT EVALUATED";
  const relevant = issues.filter((item) => item.layer === layer);
  if (relevant.some((item) => item.severity === SEVERITY.FAIL)) return "FAIL";
  if (relevant.some((item) => item.severity === SEVERITY.BLOCKED)) return "BLOCKED";
  if (relevant.some((item) => item.severity === SEVERITY.NOT_EVALUATED)) return "NOT EVALUATED";
  if (relevant.some((item) => item.severity === SEVERITY.WARNING)) return "WARNING";
  return "PASS";
}

export function finalizeReport({
  scope,
  compatibility,
  manifestPath,
  issues,
  evaluated,
  normalized,
  assets = []
}) {
  const layers = {
    structural: layerStatus(issues, "structural", evaluated.structural),
    semantic: layerStatus(issues, "semantic", evaluated.semantic),
    physical: layerStatus(issues, "physical", evaluated.physical)
  };
  const includedLayers = scope === "structural"
    ? ["structural"]
    : scope === "semantic"
      ? ["structural", "semantic"]
      : ["structural", "semantic", "physical"];
  const requestedStatuses = includedLayers.map((layer) => layers[layer]);
  const incomplete = requestedStatuses.some((status) => ["FAIL", "BLOCKED", "NOT EVALUATED"].includes(status));
  const warnings = requestedStatuses.includes("WARNING");
  const datasetReadiness = evaluated.physical
    ? incomplete
      ? "NOT READY"
      : warnings
        ? "READY WITH WARNINGS"
        : "READY"
    : "NOT EVALUATED";

  const report = {
    report_version: "1.0.0",
    scope,
    manifest_path: manifestPath ?? null,
    schema_version: "1.0.0",
    compatibility,
    validation_status: incomplete ? "FAIL" : warnings ? "WARNING" : "PASS",
    dataset_readiness: datasetReadiness,
    layers,
    summary: {
      fail: issues.filter((item) => item.severity === SEVERITY.FAIL).length,
      blocked: issues.filter((item) => item.severity === SEVERITY.BLOCKED).length,
      warning: issues.filter((item) => item.severity === SEVERITY.WARNING).length,
      not_evaluated: issues.filter((item) => item.severity === SEVERITY.NOT_EVALUATED).length,
      exit_code: incomplete ? 1 : 0
    },
    issues,
    assets
  };
  Object.defineProperty(report, "normalized_manifest", {
    value: normalized,
    enumerable: false,
    writable: false
  });
  return report;
}

export function renderValidationConsole(report) {
  const lines = [
    `Dataset validation (${report.scope})`,
    `Manifest: ${report.manifest_path ?? "in-memory"}`,
    `Compatibility: ${report.compatibility}`,
    `Structural: ${report.layers.structural}`,
    `Semantic: ${report.layers.semantic}`,
    `Physical: ${report.layers.physical}`,
    `Dataset readiness: ${report.dataset_readiness}`
  ];
  for (const item of report.issues) {
    const entity = item.entity_id ? ` ${item.entity_type}:${item.entity_id}` : "";
    lines.push(`[${item.severity}] ${item.code}${entity} ${item.json_path} — ${item.message}`.trim());
    if (item.remediation) lines.push(`  Remediation: ${item.remediation}`);
  }
  lines.push(`Exit code: ${report.summary.exit_code}`);
  return `${lines.join("\n")}\n`;
}
