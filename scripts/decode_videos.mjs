import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decodeManifestVideos, renderDecodingMarkdown, VideoDecodingError } from "../packages/video_decoding/index.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function parseArguments(args) {
  const options = {
    manifestPath: path.join(repoRoot, "datasets", "manifests", "perceive-site03-scenario007.json"),
    authorizedRoot: path.join(repoRoot, "datasets", "raw", "perceive"),
    artifactRoot: path.join(repoRoot, "reports", "generated", "video-decoding-artifacts"),
    outputJson: path.join(repoRoot, "reports", "generated", "site03-scenario007-video-decoding.json"),
    outputMarkdown: path.join(repoRoot, "reports", "generated", "site03-scenario007-video-decoding.md"),
    streamOrdinal: 0,
    timeoutSecondsPerAsset: 120,
    workerTimeoutMs: 15 * 60_000
  };
  for (let index = 0; index < args.length; index += 1) {
    const key = args[index];
    const value = args[index + 1];
    if (key === "--manifest") options.manifestPath = path.resolve(value), index += 1;
    else if (key === "--dataset-root") options.authorizedRoot = path.resolve(value), index += 1;
    else if (key === "--artifact-root") options.artifactRoot = path.resolve(value), index += 1;
    else if (key === "--output-json") options.outputJson = path.resolve(value), index += 1;
    else if (key === "--output-md") options.outputMarkdown = path.resolve(value), index += 1;
    else if (key === "--stream") options.streamOrdinal = Number(value), index += 1;
    else if (key === "--timeout-seconds") options.timeoutSecondsPerAsset = Number(value), index += 1;
    else throw new Error(`Unknown or incomplete argument '${key}'.`);
  }
  return options;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    const options = parseArguments(process.argv.slice(2));
    const report = decodeManifestVideos({ ...options, repoRoot });
    fs.mkdirSync(path.dirname(options.outputJson), { recursive: true });
    fs.mkdirSync(path.dirname(options.outputMarkdown), { recursive: true });
    fs.writeFileSync(options.outputJson, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    fs.writeFileSync(options.outputMarkdown, renderDecodingMarkdown(report), "utf8");
    process.stdout.write(`${JSON.stringify({
      status: report.verification_status,
      videos_decoded: report.completion.passed_videos,
      decoded_frames: report.totals.actual_ffmpeg_decoded_frames,
      extracted_regions: report.totals.extracted_regions,
      physical_synchronization: report.multi_camera_timeline.physical_synchronization,
      json_report: path.relative(repoRoot, options.outputJson),
      markdown_report: path.relative(repoRoot, options.outputMarkdown),
      contact_sheet: path.relative(repoRoot, report.artifacts.contact_sheet),
      processing_seconds: report.performance.total_processing_seconds
    }, null, 2)}\n`);
  } catch (error) {
    const code = error instanceof VideoDecodingError ? error.code : "DECODING_CLI_ERROR";
    process.stderr.write(`${JSON.stringify({ code, message: error.message, details: error.details ?? null }, null, 2)}\n`);
    process.exitCode = 1;
  }
}
