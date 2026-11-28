import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { validatePhysicalAssets } from "../packages/dataset_validation/physical.mjs";
import {
  isPathContained,
  resolveSecureAssetPath,
  validateRelativeAssetPath
} from "../packages/dataset_validation/secure_path.mjs";

function withFixture(callback) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "smartstore-validation-"));
  const root = path.join(base, "authorized dữ liệu");
  const outside = path.join(base, "outside");
  fs.mkdirSync(root);
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "sentinel.txt"), "synthetic outside sentinel", "utf8");
  try {
    return callback({ base, root, outside });
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}

function physicalDocument(relativePath, overrides = {}) {
  return {
    dataset: { dataset_id: "synthetic-physical-fixture" },
    dataset_root: ".",
    assets: [{
      asset_id: "asset",
      relative_path: relativePath,
      asset_type: "other",
      file_format: "txt",
      provenance: "synthetic",
      availability_status: "available",
      ...overrides
    }]
  };
}

const issueCodes = (result) => result.issues.map((item) => item.code);

test("valid Unicode and whitespace relative path resolves inside authorized root", () => withFixture(({ root }) => {
  const directory = path.join(root, "thư mục có dấu");
  fs.mkdirSync(directory);
  fs.writeFileSync(path.join(directory, "tệp thử.txt"), "synthetic", "utf8");
  const result = resolveSecureAssetPath({ canonicalRoot: fs.realpathSync(root), relativePath: "thư mục có dấu/tệp thử.txt" });
  assert.equal(result.exists, true);
  assert.equal(isPathContained(fs.realpathSync(root), result.canonicalPath), true);
}));

test("unsafe path forms are rejected before filesystem access", async (t) => {
  const cases = {
    traversal: "../sentinel.txt",
    mixed_traversal: "safe\\..\\sentinel.txt",
    posix_absolute: "/etc/passwd",
    windows_absolute: "C:\\secret.txt",
    drive_relative: "C:secret.txt",
    unc: "\\\\server\\share\\file.txt",
    device_namespace: "\\\\?\\C:\\secret.txt",
    root_relative: "\\Windows\\win.ini",
    null_byte: "safe\0file.txt",
    alternate_data_stream: "safe.txt:secret",
    reserved_device: "CON.txt",
    encoded_path: "%2e%2e/sentinel.txt"
  };
  for (const [name, value] of Object.entries(cases)) {
    await t.test(name, () => assert.throws(() => validateRelativeAssetPath(value)));
  }
});

test("prefix collision sibling is not contained", () => {
  assert.equal(isPathContained("C:\\datasets\\store", "C:\\datasets\\store_backup\\file.mp4", "win32"), false);
  assert.equal(isPathContained("C:\\datasets\\store", "C:\\datasets\\store\\file.mp4", "win32"), true);
});

test("manifest-provided root cannot authorize a sibling root", () => withFixture(({ base, root }) => {
  const document = physicalDocument("file.txt");
  document.dataset_root = "outside";
  const result = validatePhysicalAssets(document, { workspaceRoot: base, authorizedRoot: root });
  assert.ok(issueCodes(result).includes("MANIFEST_ROOT_UNAUTHORIZED"));
}));

test("existing regular file validates size and streaming SHA-256", () => withFixture(({ root }) => {
  const content = Buffer.from("synthetic physical fixture");
  fs.writeFileSync(path.join(root, "asset.txt"), content);
  const sha256 = crypto.createHash("sha256").update(content).digest("hex");
  const document = physicalDocument("asset.txt", { file_size_bytes: content.length, sha256 });
  const result = validatePhysicalAssets(document, { workspaceRoot: root, authorizedRoot: root });
  assert.equal(result.assets[0].status, "PASS", JSON.stringify(result.issues));
  assert.equal(result.assets[0].checksum_match, true);
}));

test("empty regular file is valid when zero size and SHA-256 are declared", () => withFixture(({ root }) => {
  const content = Buffer.alloc(0);
  fs.writeFileSync(path.join(root, "empty.txt"), content);
  const sha256 = crypto.createHash("sha256").update(content).digest("hex");
  const result = validatePhysicalAssets(
    physicalDocument("empty.txt", { file_size_bytes: 0, sha256 }),
    { workspaceRoot: root, authorizedRoot: root }
  );
  assert.equal(result.assets[0].status, "PASS", JSON.stringify(result.issues));
  assert.equal(result.assets[0].size_bytes, 0);
  assert.equal(result.assets[0].checksum_match, true);
}));

test("missing checksum remains a stable warning without hiding file readiness", () => withFixture(({ root }) => {
  fs.writeFileSync(path.join(root, "asset.txt"), "synthetic", "utf8");
  const result = validatePhysicalAssets(physicalDocument("asset.txt"), {
    workspaceRoot: root,
    authorizedRoot: root
  });
  const warning = result.issues.find((item) => item.code === "ASSET_CHECKSUM_NOT_PROVIDED");
  assert.equal(result.assets[0].status, "PASS");
  assert.deepEqual(
    [warning.layer, warning.severity, warning.entity_id, warning.json_path],
    ["physical", "WARNING", "asset", "/assets/0"]
  );
}));

test("streaming hash read failure is distinct from checksum mismatch", () => withFixture(({ root }) => {
  fs.writeFileSync(path.join(root, "asset.txt"), "synthetic", "utf8");
  const result = validatePhysicalAssets(
    physicalDocument("asset.txt", { sha256: "0".repeat(64) }),
    {
      workspaceRoot: root,
      authorizedRoot: root,
      hashFile: () => { throw new Error("synthetic read failure"); }
    }
  );
  const issue = result.issues.find((item) => item.code === "ASSET_HASH_UNREADABLE");
  assert.equal(result.assets[0].status, "FAIL");
  assert.deepEqual(
    [issue.layer, issue.severity, issue.entity_id, issue.json_path],
    ["physical", "FAIL", "asset", "/assets/0/sha256"]
  );
  assert.equal(result.issues.some((item) => item.code === "ASSET_CHECKSUM_MISMATCH"), false);
}));

test("missing file, directory, size mismatch, checksum mismatch, and not-acquired are distinct", async (t) => {
  await t.test("missing", () => withFixture(({ root }) => {
    const result = validatePhysicalAssets(physicalDocument("missing.txt"), { workspaceRoot: root, authorizedRoot: root });
    assert.ok(issueCodes(result).includes("ASSET_MISSING"));
  }));
  await t.test("directory", () => withFixture(({ root }) => {
    fs.mkdirSync(path.join(root, "directory"));
    const result = validatePhysicalAssets(physicalDocument("directory"), { workspaceRoot: root, authorizedRoot: root });
    assert.ok(issueCodes(result).includes("ASSET_NOT_REGULAR_FILE"));
  }));
  await t.test("size", () => withFixture(({ root }) => {
    fs.writeFileSync(path.join(root, "asset.txt"), "abc");
    const result = validatePhysicalAssets(physicalDocument("asset.txt", { file_size_bytes: 10 }), { workspaceRoot: root, authorizedRoot: root });
    assert.ok(issueCodes(result).includes("ASSET_SIZE_MISMATCH"));
  }));
  await t.test("checksum", () => withFixture(({ root }) => {
    fs.writeFileSync(path.join(root, "asset.txt"), "abc");
    const result = validatePhysicalAssets(physicalDocument("asset.txt", { sha256: "0".repeat(64) }), { workspaceRoot: root, authorizedRoot: root });
    assert.ok(issueCodes(result).includes("ASSET_CHECKSUM_MISMATCH"));
  }));
  await t.test("not acquired", () => withFixture(({ root }) => {
    const result = validatePhysicalAssets(physicalDocument("missing.txt", { availability_status: "not_acquired" }), { workspaceRoot: root, authorizedRoot: root });
    assert.ok(issueCodes(result).includes("ASSET_NOT_ACQUIRED"));
    assert.equal(result.assets[0].status, "BLOCKED");
  }));
});

test("unsafe asset is not read or hashed", () => withFixture(({ root }) => {
  let hashCalls = 0;
  const document = physicalDocument("../outside/sentinel.txt", { sha256: "0".repeat(64) });
  const result = validatePhysicalAssets(document, {
    workspaceRoot: root,
    authorizedRoot: root,
    hashFile: () => { hashCalls += 1; return "0".repeat(64); }
  });
  assert.ok(issueCodes(result).includes("PATH_TRAVERSAL"));
  assert.equal(hashCalls, 0);
}));

test("junction escape and missing asset through redirected parent are rejected", () => withFixture(({ root, outside }) => {
  const junction = path.join(root, "junction-out");
  fs.symlinkSync(outside, junction, "junction");
  assert.throws(
    () => resolveSecureAssetPath({ canonicalRoot: fs.realpathSync(root), relativePath: "junction-out/sentinel.txt" }),
    (error) => error.code === "PATH_REDIRECTION_ESCAPE"
  );
  assert.throws(
    () => resolveSecureAssetPath({ canonicalRoot: fs.realpathSync(root), relativePath: "junction-out/missing.txt" }),
    (error) => error.code === "PATH_REDIRECTION_ESCAPE"
  );
}));

test("internal junction is allowed and broken junction is reported", () => withFixture(({ root, base }) => {
  const internalTarget = path.join(root, "internal-target");
  fs.mkdirSync(internalTarget);
  fs.writeFileSync(path.join(internalTarget, "asset.txt"), "synthetic", "utf8");
  fs.symlinkSync(internalTarget, path.join(root, "internal-link"), "junction");
  const allowed = resolveSecureAssetPath({ canonicalRoot: fs.realpathSync(root), relativePath: "internal-link/asset.txt" });
  assert.equal(allowed.exists, true);
  assert.equal(isPathContained(fs.realpathSync(root), allowed.canonicalPath), true);

  const brokenTarget = path.join(base, "temporary-target");
  fs.mkdirSync(brokenTarget);
  fs.symlinkSync(brokenTarget, path.join(root, "broken-link"), "junction");
  fs.rmSync(brokenTarget, { recursive: true, force: true });
  assert.throws(
    () => resolveSecureAssetPath({ canonicalRoot: fs.realpathSync(root), relativePath: "broken-link/missing.txt" }),
    (error) => error.code === "PATH_BROKEN_LINK"
  );
}));

test("file symlink escape is rejected when Windows grants symlink privilege", (t) => withFixture(({ root, outside }) => {
  const link = path.join(root, "file-link.txt");
  try {
    fs.symlinkSync(path.join(outside, "sentinel.txt"), link, "file");
  } catch (error) {
    if (error.code === "EPERM") {
      t.skip("Windows denied file-symlink creation (EPERM); junction escape uses the same canonical containment path and was executed separately.");
      return;
    }
    throw error;
  }
  assert.throws(
    () => resolveSecureAssetPath({ canonicalRoot: fs.realpathSync(root), relativePath: "file-link.txt" }),
    (error) => error.code === "PATH_REDIRECTION_ESCAPE"
  );
}));
