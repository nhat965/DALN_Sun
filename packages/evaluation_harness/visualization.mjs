import fs from "node:fs";
import path from "node:path";

const esc = (value) => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const svg = (width, height, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#f8fafc"/>${body}</svg>\n`;

function write(file, content) { fs.writeFileSync(file, content, "utf8"); return file; }

export function writeEvaluationVisualizations({ outputRoot, readiness, operational, associationDiagnostics }) {
  fs.mkdirSync(outputRoot, { recursive: true });
  const groupedMap = readiness.reduce((groups, item) => {
    const key = item.result.metric.coordinate_domain;
    if (!groups[key]) groups[key] = [];
    groups[key].push(item);
    return groups;
  }, {});
  const grouped = Object.entries(groupedMap);
  let y = 75;
  const readinessRows = grouped.map(([domain, rows]) => {
    const color = rows.every((row) => row.readiness === "NOT_EVALUATED") ? "#b45309" : "#166534";
    const result = `<rect x="40" y="${y - 25}" width="880" height="44" rx="7" fill="#fff" stroke="#cbd5e1"/><text x="58" y="${y}" font-family="Arial" font-size="18" fill="#0f172a">${esc(domain)}</text><text x="650" y="${y}" font-family="Arial" font-size="16" fill="${color}">${rows.length} metrics · NOT EVALUATED</text>`;
    y += 55; return result;
  }).join("");
  const readinessFile = write(path.join(outputRoot, "metric-readiness-matrix.svg"), svg(960, Math.max(260, y + 20), `<text x="40" y="38" font-family="Arial" font-size="25" fill="#0f172a">P1-09 metric readiness — no unevaluated metric is plotted as zero</text>${readinessRows}`));

  const evaluated = operational.filter((item) => item.status === "EVALUATED");
  let oy = 78;
  const bars = evaluated.map((item) => {
    const width = Math.round(item.value * 560);
    const result = `<text x="35" y="${oy}" font-family="Arial" font-size="15" fill="#0f172a">${esc(item.name)}</text><rect x="340" y="${oy - 18}" width="560" height="22" rx="4" fill="#e2e8f0"/><rect x="340" y="${oy - 18}" width="${width}" height="22" rx="4" fill="#2563eb"/><text x="910" y="${oy}" font-family="Arial" font-size="14" fill="#0f172a">${item.numerator}/${item.denominator} (${(item.value * 100).toFixed(1)}%)</text>`;
    oy += 50; return result;
  }).join("");
  const operationalFile = write(path.join(outputRoot, "operational-accounting.svg"), svg(1080, oy + 25, `<text x="35" y="38" font-family="Arial" font-size="25" fill="#0f172a">Operational diagnostics — ratios are not scientific accuracy</text>${bars}`));

  const categories = [
    ["Temporal rejection", associationDiagnostics.temporal_rejections, "#64748b"],
    ["Geometry rejection", associationDiagnostics.geometry_rejections, "#dc2626"],
    ["Insufficient evidence", associationDiagnostics.insufficient_evidence, "#9333ea"],
    ["Ambiguous eligible", associationDiagnostics.ambiguous_candidates, "#d97706"],
    ["Accepted match", associationDiagnostics.accepted_matches, "#16a34a"],
  ];
  const max = Math.max(...categories.map(([, count]) => count), 1);
  const rejectionBars = categories.map(([label, count, color], index) => {
    const x = 85 + index * 165; const height = Math.round((count / max) * 250);
    return `<rect x="${x}" y="${355 - height}" width="95" height="${height}" fill="${color}"/><text x="${x + 47}" y="${385}" text-anchor="middle" font-family="Arial" font-size="14" fill="#0f172a">${esc(label)}</text><text x="${x + 47}" y="${340 - height}" text-anchor="middle" font-family="Arial" font-size="18" fill="#0f172a">${count}</text>`;
  }).join("");
  const rejectionFile = write(path.join(outputRoot, "association-candidate-outcomes.svg"), svg(920, 430, `<text x="35" y="38" font-family="Arial" font-size="25" fill="#0f172a">P1-08 candidate outcomes retained by P1-09</text><text x="35" y="64" font-family="Arial" font-size="15" fill="#b91c1c">Frozen thresholds; no tuning; denominator ${associationDiagnostics.candidate_denominator}</text><line x1="55" y1="355" x2="875" y2="355" stroke="#94a3b8"/>${rejectionBars}`));
  return { metric_readiness_matrix: readinessFile, operational_accounting: operationalFile, association_candidate_outcomes: rejectionFile };
}
