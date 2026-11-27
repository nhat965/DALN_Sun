import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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
  const directory = process.argv[2] ?? "datasets/raw/perceive/testcases/007_site03_sparse_tracks";
  const files = fs.readdirSync(directory).filter((name) => name.endsWith(".mp4")).sort();
  console.log(JSON.stringify(files.map((name) => inspectMp4(path.join(directory, name))), null, 2));
}
