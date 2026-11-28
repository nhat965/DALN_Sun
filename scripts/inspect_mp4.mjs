import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  inspectManifestVideos,
  renderInspectionMarkdown,
  VideoInspectionError
} from "../packages/video_inspection/index.mjs";

function readBoxHeader(buffer, offset) {
  let size = buffer.readUInt32BE(offset);
  const type = buffer.toString("ascii", offset + 4, offset + 8);
  let headerSize = 8;
  if (size === 1) {
    size = Number(buffer.readBigUInt64BE(offset + 8));
    headerSize = 16;
  } else if (size === 0) {
    size = buffer.length - offset;
  }
  return { type, size, headerSize, start: offset, dataStart: offset + headerSize, end: offset + size };
}

function boxes(buffer, start, end) {
  const result = [];
  let offset = start;
  while (offset + 8 <= end) {
    const box = readBoxHeader(buffer, offset);
    if (box.size < box.headerSize || box.end > end) break;
    result.push(box);
    offset = box.end;
  }
  return result;
}

function child(buffer, parent, type) {
  return boxes(buffer, parent.dataStart, parent.end).find((box) => box.type === type);
}

function parseTkhd(buffer, box) {
  return {
    width: buffer.readUInt32BE(box.end - 8) / 65536,
    height: buffer.readUInt32BE(box.end - 4) / 65536
  };
}

function parseMdhd(buffer, box) {
  const version = buffer.readUInt8(box.dataStart);
  const base = box.dataStart + 4;
  const timescaleOffset = version === 1 ? base + 16 : base + 8;
  const durationOffset = timescaleOffset + 4;
  const timescale = buffer.readUInt32BE(timescaleOffset);
  const duration = version === 1 ? Number(buffer.readBigUInt64BE(durationOffset)) : buffer.readUInt32BE(durationOffset);
  return { timescale, duration, durationSeconds: duration / timescale };
}

export function inspectMp4(filePath) {
  const buffer = fs.readFileSync(filePath);
  const top = boxes(buffer, 0, buffer.length);
  const moov = top.find((box) => box.type === "moov");
  if (!moov) throw new Error(`${filePath}: missing moov box`);
  for (const trak of boxes(buffer, moov.dataStart, moov.end).filter((box) => box.type === "trak")) {
    const mdia = child(buffer, trak, "mdia");
    const hdlr = mdia && child(buffer, mdia, "hdlr");
    if (!mdia || !hdlr || buffer.toString("ascii", hdlr.dataStart + 8, hdlr.dataStart + 12) !== "vide") continue;
    const tkhd = child(buffer, trak, "tkhd");
    const mdhd = child(buffer, mdia, "mdhd");
    const minf = child(buffer, mdia, "minf");
    const stbl = minf && child(buffer, minf, "stbl");
    const stsz = stbl && child(buffer, stbl, "stsz");
    const dimensions = parseTkhd(buffer, tkhd);
    const timing = parseMdhd(buffer, mdhd);
    const sampleCount = stsz ? buffer.readUInt32BE(stsz.dataStart + 8) : null;
    return {
      file: path.basename(filePath),
      bytes: buffer.length,
      ...dimensions,
      ...timing,
      sampleCount,
      fps: sampleCount / timing.durationSeconds
    };
  }
  throw new Error(`${filePath}: missing video track`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const defaults = {
    manifest: path.join(repoRoot, "datasets", "manifests", "perceive-site03-scenario007.json"),
    datasetRoot: path.join(repoRoot, "datasets", "raw", "perceive"),
    json: path.join(repoRoot, "reports", "generated", "site03-scenario007-video-inspection.json"),
    markdown: path.join(repoRoot, "reports", "generated", "site03-scenario007-video-inspection.md"),
    stream: 0,
    timeout: 30_000
  };
  const options = { ...defaults };
  const args = process.argv.slice(2);
  try {
    for (let index = 0; index < args.length; index += 1) {
      const key = args[index];
      const value = args[index + 1];
      if (key === "--manifest") options.manifest = path.resolve(value), index += 1;
      else if (key === "--dataset-root") options.datasetRoot = path.resolve(value), index += 1;
      else if (key === "--output-json") options.json = path.resolve(value), index += 1;
      else if (key === "--output-md") options.markdown = path.resolve(value), index += 1;
      else if (key === "--stream") options.stream = Number(value), index += 1;
      else if (key === "--timeout-ms") options.timeout = Number(value), index += 1;
      else throw new Error(`Unknown or incomplete argument '${key}'.`);
    }
    if (!Number.isInteger(options.stream) || options.stream < 0 || !Number.isFinite(options.timeout) || options.timeout <= 0) {
      throw new Error("--stream must be a non-negative integer and --timeout-ms must be positive.");
    }
    const report = inspectManifestVideos({
      manifestPath: options.manifest,
      authorizedRoot: options.datasetRoot,
      repoRoot,
      streamOrdinal: options.stream,
      timeoutMs: options.timeout
    });
    fs.mkdirSync(path.dirname(options.json), { recursive: true });
    fs.mkdirSync(path.dirname(options.markdown), { recursive: true });
    fs.writeFileSync(options.json, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    fs.writeFileSync(options.markdown, renderInspectionMarkdown(report), "utf8");
    process.stdout.write(`${JSON.stringify({
      status: report.verification_status,
      videos_inspected: report.videos.length,
      physical_synchronization: report.multi_camera.physical_synchronization_status,
      json_report: path.relative(repoRoot, options.json),
      markdown_report: path.relative(repoRoot, options.markdown),
      runtime_ms: report.inspection_runtime_ms
    }, null, 2)}\n`);
    if (report.inspection_completion.failed_assets > 0) process.exitCode = 1;
  } catch (error) {
    const code = error instanceof VideoInspectionError ? error.code : "INSPECTION_CLI_ERROR";
    process.stderr.write(`${JSON.stringify({ code, message: error.message, details: error.details ?? null }, null, 2)}\n`);
    process.exitCode = 1;
  }
}
