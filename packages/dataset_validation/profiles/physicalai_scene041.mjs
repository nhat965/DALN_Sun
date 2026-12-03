import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { issue, SEVERITY } from "../report.mjs";
import { ffmpegDiscoveries } from "../../environment_doctor/index.mjs";
import { POLICY, REPO_ROOT, requireMetadata, inspectCalibration } from "../../physicalai_source/policy.mjs";

export function validatePhysicalaiScene041Profile(document, { canonicalRoot } = {}) {
  const issues = [];
  const failure = (code, message) => issues.push(issue({ code, severity: SEVERITY.FAIL, layer: "physical", entityType: "dataset", entityId: POLICY.scope.dataset_id, jsonPath: "/extensions/physicalai", message, remediation: "Use only the pinned scene041 source profile and approved raw assets; do not weaken validation." }));
  try {
    requireMetadata(document);
    const expected = path.resolve(REPO_ROOT, POLICY.raw_root);
    if (!canonicalRoot || path.relative(expected, canonicalRoot) !== "") throw Object.assign(new Error("Canonical root must equal the approved repository raw root."), {code:"PHYSICALAI_ROOT_INVALID"});
    const files = [];
    function visit(directory) {
      for (const e of fs.readdirSync(directory, { withFileTypes: true })) {
        const child = path.join(directory, e.name);
        if (e.isSymbolicLink()) throw Object.assign(new Error("Source profile rejects redirected directory entries."), {code:"PHYSICALAI_LINK_REJECTED"});
        if (e.isDirectory()) visit(child); else if (e.isFile()) files.push(path.relative(canonicalRoot, child).replaceAll("\\", "/"));
        else throw new Error("Only regular source files are allowed.");
      }
    }
    visit(canonicalRoot);
    if (files.length !== 21 || files.some(rel => !Object.hasOwn(POLICY.assets, rel))) throw Object.assign(new Error("Raw tree must contain exactly the approved21 files."), {code:"PHYSICALAI_RAW_ALLOWLIST"});
    const tools = ffmpegDiscoveries({ env: process.env, repoRoot: REPO_ROOT });
    if (!tools.ffprobe) throw Object.assign(new Error("Existing FFprobe is required."), {code:"PHYSICALAI_FFPROBE_UNAVAILABLE"});
    for (const camera of POLICY.camera_ids) {
      inspectCalibration(camera, JSON.parse(fs.readFileSync(path.join(canonicalRoot,camera,"calibration.json"), "utf8")));
      const probe = spawnSync(tools.ffprobe.path, ["-v","error","-select_streams","v:0","-show_streams","-of","json",path.join(canonicalRoot,camera,"video.mp4")], { encoding:"utf8", timeout:20000, maxBuffer:1024*1024, windowsHide:true });
      if (probe.status !== 0) throw Object.assign(new Error("FFprobe failed."), {code:"PHYSICALAI_VIDEO_PROBE_FAILED"});
      const streams = JSON.parse(probe.stdout).streams;
      if (streams.length !== 1 || streams[0].width !== 1920 || streams[0].height !== 1080 || streams[0].codec_name !== "h264" || streams[0].r_frame_rate !== "30/1" || streams[0].avg_frame_rate !== "30/1" || streams[0].time_base !== "1/15360" || Number(streams[0].start_pts) !== 0 || Number(streams[0].nb_frames) !== 23994) throw Object.assign(new Error("Observed video metadata does not match the pinned source timeline."), {code:"PHYSICALAI_ACTUAL_TIMELINE_MISMATCH"});
    }
    issues.push(issue({ code:"PHYSICALAI_WORLD_SEMANTICS_BLOCKED", severity:SEVERITY.WARNING, layer:"physical", entityType:"dataset", entityId:POLICY.scope.dataset_id, jsonPath:"/coordinate_systems", message:"Numerical calibration and container timeline validated; physical sync, world semantics and scientific scoring remain unresolved.", remediation:"Use explicit fail-closed source capabilities and approve evaluation protocols separately." }));
  } catch (error) { failure(error.code ?? "PHYSICALAI_PROFILE_INVALID", error.message); }
  return { issues };
}
