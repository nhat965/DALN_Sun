import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

function subtract(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function magnitude(vector) {
  return Math.hypot(...vector);
}

function vertexKey(vertex) {
  return vertex.map((value) => value.toFixed(7)).join(",");
}

function edgeKey(a, b) {
  const ka = vertexKey(a);
  const kb = vertexKey(b);
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
}

export function parseAsciiStl(filePath) {
  const source = fs.readFileSync(filePath, "utf8");
  if (!source.trimStart().startsWith("solid")) {
    throw new Error(`${filePath}: only ASCII STL is supported by this Phase 0 inspector`);
  }

  const number = "[-+]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][-+]?\\d+)?";
  const facetPattern = new RegExp(
    `facet\\s+normal\\s+(${number})\\s+(${number})\\s+(${number})` +
      `\\s+outer\\s+loop` +
      `\\s+vertex\\s+(${number})\\s+(${number})\\s+(${number})` +
      `\\s+vertex\\s+(${number})\\s+(${number})\\s+(${number})` +
      `\\s+vertex\\s+(${number})\\s+(${number})\\s+(${number})` +
      `\\s+endloop\\s+endfacet`,
    "g"
  );

  const triangles = [];
  for (const match of source.matchAll(facetPattern)) {
    const values = match.slice(1).map(Number);
    triangles.push({
      normal: values.slice(0, 3),
      vertices: [values.slice(3, 6), values.slice(6, 9), values.slice(9, 12)]
    });
  }
  if (triangles.length === 0) throw new Error(`${filePath}: no STL facets parsed`);
  return triangles;
}

export function inspectStl(filePath) {
  const triangles = parseAsciiStl(filePath);
  const minimum = [Infinity, Infinity, Infinity];
  const maximum = [-Infinity, -Infinity, -Infinity];
  const uniqueVertices = new Set();
  const edgeCounts = new Map();
  const zCounts = new Map();
  const orientation = { horizontal: 0, vertical: 0, sloped: 0 };
  let surfaceArea = 0;
  let signedVolume = 0;

  for (const triangle of triangles) {
    for (const vertex of triangle.vertices) {
      uniqueVertices.add(vertexKey(vertex));
      for (let axis = 0; axis < 3; axis += 1) {
        minimum[axis] = Math.min(minimum[axis], vertex[axis]);
        maximum[axis] = Math.max(maximum[axis], vertex[axis]);
      }
      const zKey = vertex[2].toFixed(4);
      zCounts.set(zKey, (zCounts.get(zKey) ?? 0) + 1);
    }
    const [a, b, c] = triangle.vertices;
    const faceCross = cross(subtract(b, a), subtract(c, a));
    surfaceArea += magnitude(faceCross) / 2;
    signedVolume += dot(a, cross(b, c)) / 6;
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const key = edgeKey(u, v);
      edgeCounts.set(key, (edgeCounts.get(key) ?? 0) + 1);
    }
    const normalMagnitude = magnitude(triangle.normal);
    const absNz = normalMagnitude > 0 ? Math.abs(triangle.normal[2] / normalMagnitude) : 0;
    if (absNz >= 0.8) orientation.horizontal += 1;
    else if (absNz <= 0.2) orientation.vertical += 1;
    else orientation.sloped += 1;
  }

  const boundaryEdges = [...edgeCounts.values()].filter((count) => count === 1).length;
  const nonManifoldEdges = [...edgeCounts.values()].filter((count) => count > 2).length;
  const dominantZLevels = [...zCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([z, vertexOccurrences]) => ({ z: Number(z), vertexOccurrences }));

  return {
    file: path.basename(filePath),
    format: "ascii-stl",
    bytes: fs.statSync(filePath).size,
    triangles: triangles.length,
    uniqueVertices: uniqueVertices.size,
    bounds: { min: minimum, max: maximum, size: maximum.map((value, axis) => value - minimum[axis]) },
    surfaceAreaInFileUnitsSquared: surfaceArea,
    signedVolumeInFileUnitsCubed: signedVolume,
    orientationTriangles: orientation,
    boundaryEdges,
    nonManifoldEdges,
    watertightByEdgeCount: boundaryEdges === 0 && nonManifoldEdges === 0,
    dominantZLevels,
    unit: "unspecified_by_stl"
  };
}

export function writeTopDownSvg(filePath, outputPath) {
  const triangles = parseAsciiStl(filePath);
  const summary = inspectStl(filePath);
  const { min, size } = summary.bounds;
  const padding = Math.max(size[0], size[1]) * 0.03;
  const lines = [];
  const seen = new Set();
  for (const triangle of triangles) {
    const [a, b, c] = triangle.vertices;
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const key = edgeKey(u, v);
      if (seen.has(key)) continue;
      seen.add(key);
      lines.push(`<line x1="${u[0]}" y1="${-u[1]}" x2="${v[0]}" y2="${-v[1]}"/>`);
    }
  }
  const viewBox = [min[0] - padding, -(min[1] + size[1]) - padding, size[0] + 2 * padding, size[1] + 2 * padding];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox.join(" ")}" width="1200" height="800">
  <rect x="${viewBox[0]}" y="${viewBox[1]}" width="${viewBox[2]}" height="${viewBox[3]}" fill="#f8fafc"/>
  <g fill="none" stroke="#0f4c81" stroke-width="0.006" opacity="0.58">${lines.join("")}</g>
  <text x="${min[0]}" y="${-(min[1] + size[1]) + padding}" font-size="0.18" fill="#0f172a">${path.basename(filePath)} — top-down mesh edges; STL units unspecified</text>
</svg>`;
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, svg);
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuffer = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])));
  return Buffer.concat([length, typeBuffer, data, checksum]);
}

export function writeTopDownPng(filePath, outputPath, width = 1200, height = 900) {
  const triangles = parseAsciiStl(filePath);
  const summary = inspectStl(filePath);
  const { min, size } = summary.bounds;
  const margin = 30;
  const scale = Math.min((width - 2 * margin) / size[0], (height - 2 * margin) / size[1]);
  const pixels = Buffer.alloc(width * height * 3, 248);
  const seen = new Set();
  const project = ([x, y]) => [
    Math.round(margin + (x - min[0]) * scale),
    Math.round(height - margin - (y - min[1]) * scale)
  ];
  const setPixel = (x, y) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const offset = (y * width + x) * 3;
    pixels[offset] = 15;
    pixels[offset + 1] = 76;
    pixels[offset + 2] = 129;
  };
  const drawLine = (from, to) => {
    let [x0, y0] = project(from);
    const [x1, y1] = project(to);
    const dx = Math.abs(x1 - x0);
    const sx = x0 < x1 ? 1 : -1;
    const dy = -Math.abs(y1 - y0);
    const sy = y0 < y1 ? 1 : -1;
    let error = dx + dy;
    while (true) {
      setPixel(x0, y0);
      if (x0 === x1 && y0 === y1) break;
      const doubled = 2 * error;
      if (doubled >= dy) { error += dy; x0 += sx; }
      if (doubled <= dx) { error += dx; y0 += sy; }
    }
  };
  for (const triangle of triangles) {
    const [a, b, c] = triangle.vertices;
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const key = edgeKey(u, v);
      if (seen.has(key)) continue;
      seen.add(key);
      drawLine(u, v);
    }
  }
  const scanlines = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * (width * 3 + 1);
    scanlines[rowOffset] = 0;
    pixels.copy(scanlines, rowOffset + 1, y * width * 3, (y + 1) * width * 3);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(scanlines)),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, png);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2).filter((argument) => argument !== "--svg");
  if (args.length === 0) throw new Error("Usage: node scripts/inspect_stl.mjs <file.stl> [more.stl] [--svg]");
  const reports = args.map(inspectStl);
  console.log(JSON.stringify(reports, null, 2));
  if (process.argv.includes("--svg")) {
    for (const filePath of args) {
      const outputPath = path.join("reports", "generated", `${path.basename(filePath, ".stl")}.topdown.svg`);
      writeTopDownSvg(filePath, outputPath);
      console.error(`Wrote ${outputPath}`);
      const pngPath = path.join("reports", "generated", `${path.basename(filePath, ".stl")}.topdown.png`);
      writeTopDownPng(filePath, pngPath);
      console.error(`Wrote ${pngPath}`);
    }
  }
}
