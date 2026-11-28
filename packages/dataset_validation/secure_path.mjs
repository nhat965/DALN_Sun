import fs from "node:fs";
import path from "node:path";

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

export class SecurePathError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "SecurePathError";
    this.code = code;
  }
}

export function isPathContained(rootPath, candidatePath, platform = process.platform) {
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  const relative = pathApi.relative(rootPath, candidatePath);
  return relative === "" || (!relative.startsWith(`..${pathApi.sep}`) && relative !== ".." && !pathApi.isAbsolute(relative));
}

export function validateRelativeAssetPath(value) {
  if (typeof value !== "string" || value.length === 0) {
    throw new SecurePathError("PATH_INVALID", "Asset path must be a non-empty string.");
  }
  if (value.includes("\0")) throw new SecurePathError("PATH_NULL_BYTE", "Null bytes are forbidden in asset paths.");
  if (value.includes("%")) throw new SecurePathError("PATH_ENCODED_UNSUPPORTED", "Percent-encoded paths are not interpreted or supported.");
  if (/^[A-Za-z]:/.test(value)) throw new SecurePathError("PATH_DRIVE_QUALIFIED", "Windows drive-qualified and drive-relative paths are forbidden.");
  if (/^(?:\\\\[?.]\\|\/\/\?\/|\/\/\.\/)/.test(value)) throw new SecurePathError("PATH_DEVICE_NAMESPACE", "Windows device namespace paths are forbidden.");
  if (/^(?:\\\\|\/\/)/.test(value)) throw new SecurePathError("PATH_UNC", "UNC paths are forbidden.");
  if (/^[\\/]/.test(value) || path.posix.isAbsolute(value) || path.win32.isAbsolute(value)) {
    throw new SecurePathError("PATH_ABSOLUTE", "Absolute and root-relative paths are forbidden.");
  }

  const components = value.split(/[\\/]/);
  if (components.some((component) => component === "..")) {
    throw new SecurePathError("PATH_TRAVERSAL", "Parent-directory traversal is forbidden.");
  }
  if (components.some((component) => component === "" || component === ".")) {
    throw new SecurePathError("PATH_INVALID_COMPONENT", "Empty and current-directory path components are forbidden.");
  }
  for (const component of components) {
    if (component.includes(":")) throw new SecurePathError("PATH_ALTERNATE_DATA_STREAM", "Colon and alternate-data-stream syntax are forbidden.");
    if (/[. ]$/.test(component)) throw new SecurePathError("PATH_INVALID_COMPONENT", "Path components ending in dot or space are forbidden.");
    if (WINDOWS_RESERVED.test(component)) throw new SecurePathError("PATH_RESERVED_DEVICE", `Reserved Windows device name '${component}' is forbidden.`);
  }
  return components.join(path.sep);
}

function realpathNative(target) {
  return fs.realpathSync.native ? fs.realpathSync.native(target) : fs.realpathSync(target);
}

function statOrNull(target, lstat = false) {
  try {
    return lstat ? fs.lstatSync(target) : fs.statSync(target);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  }
}

export function prepareAuthorizedDatasetRoot({ workspaceRoot, authorizedRoot, manifestDatasetRoot }) {
  if (!authorizedRoot) {
    throw new SecurePathError("AUTHORIZED_ROOT_REQUIRED", "Physical validation requires an explicit authorized dataset root.");
  }
  const absoluteAuthorized = path.resolve(authorizedRoot);
  const rootStat = statOrNull(absoluteAuthorized);
  if (!rootStat) throw new SecurePathError("AUTHORIZED_ROOT_MISSING", "Authorized dataset root does not exist.");
  if (!rootStat.isDirectory()) throw new SecurePathError("AUTHORIZED_ROOT_NOT_DIRECTORY", "Authorized dataset root is not a directory.");
  const canonicalRoot = realpathNative(absoluteAuthorized);

  if (manifestDatasetRoot !== ".") {
    const normalizedDeclared = validateRelativeAssetPath(manifestDatasetRoot);
    const declaredAbsolute = path.resolve(workspaceRoot, normalizedDeclared);
    let declaredCanonical = declaredAbsolute;
    const declaredStat = statOrNull(declaredAbsolute);
    if (declaredStat) declaredCanonical = realpathNative(declaredAbsolute);
    if (path.relative(canonicalRoot, declaredCanonical) !== "" || path.relative(declaredCanonical, canonicalRoot) !== "") {
      throw new SecurePathError(
        "MANIFEST_ROOT_UNAUTHORIZED",
        "Manifest dataset_root does not exactly match the runtime-authorized dataset root."
      );
    }
  }
  return { authorizedRoot: absoluteAuthorized, canonicalRoot };
}

function nearestExistingAncestor(target, stopAt) {
  let current = target;
  while (true) {
    const stat = statOrNull(current, true);
    if (stat) return { path: current, stat };
    if (path.relative(stopAt, current) === "") return null;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

export function resolveSecureAssetPath({ canonicalRoot, relativePath }) {
  const normalized = validateRelativeAssetPath(relativePath);
  const candidate = path.resolve(canonicalRoot, normalized);
  if (!isPathContained(canonicalRoot, candidate)) {
    throw new SecurePathError("PATH_OUTSIDE_ROOT", "Asset path escapes the authorized dataset root lexically.");
  }

  const existing = nearestExistingAncestor(candidate, canonicalRoot);
  if (!existing) throw new SecurePathError("AUTHORIZED_ROOT_MISSING", "No existing authorized-root ancestor was found.");

  let canonicalExisting;
  try {
    canonicalExisting = realpathNative(existing.path);
  } catch (error) {
    if (existing.stat.isSymbolicLink()) {
      throw new SecurePathError("PATH_BROKEN_LINK", "Asset path contains a broken symbolic link or junction.");
    }
    throw error;
  }
  if (!isPathContained(canonicalRoot, canonicalExisting)) {
    throw new SecurePathError("PATH_REDIRECTION_ESCAPE", "Asset path escapes through a symbolic link or junction.");
  }

  const candidateStat = statOrNull(candidate, true);
  if (!candidateStat) {
    return { path: candidate, exists: false, canonicalPath: null, redirected: existing.path !== candidate };
  }
  let canonicalCandidate;
  try {
    canonicalCandidate = realpathNative(candidate);
  } catch (error) {
    if (candidateStat.isSymbolicLink()) {
      throw new SecurePathError("PATH_BROKEN_LINK", "Asset is a broken symbolic link.");
    }
    throw error;
  }
  if (!isPathContained(canonicalRoot, canonicalCandidate)) {
    throw new SecurePathError("PATH_REDIRECTION_ESCAPE", "Asset resolves outside the authorized dataset root.");
  }
  return {
    path: candidate,
    exists: true,
    canonicalPath: canonicalCandidate,
    redirected: path.relative(candidate, canonicalCandidate) !== ""
  };
}
