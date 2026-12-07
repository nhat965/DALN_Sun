import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const STATUS = Object.freeze({
  PASS: "PASS",
  WARNING: "WARNING",
  FAIL: "FAIL",
  OPTIONAL: "OPTIONAL",
  NOT_INSTALLED: "NOT INSTALLED"
});

function candidateFiles(base, name, platform) {
  let stat;
  try {
    stat = fs.statSync(base);
  } catch {
    stat = null;
  }
  if (stat?.isFile()) return [base];
  const suffixes = platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
  return suffixes.map((suffix) => path.join(base, `${name}${suffix}`));
}

export function discoverExecutable({
  name,
  explicitCandidates = [],
  pathValue = process.env.PATH ?? "",
  platform = process.platform
}) {
  const candidates = [];
  for (const item of explicitCandidates) {
    if (!item?.value) continue;
    for (const file of candidateFiles(path.resolve(item.value), name, platform)) {
      candidates.push({ path: file, source: item.source ?? "explicit" });
    }
  }
  for (const directory of pathValue.split(path.delimiter).filter(Boolean)) {
    for (const file of candidateFiles(directory, name, platform)) {
      candidates.push({ path: file, source: "PATH" });
    }
  }

  const seen = new Set();
  for (const candidate of candidates) {
    const key = platform === "win32" ? candidate.path.toLowerCase() : candidate.path;
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      if (fs.statSync(candidate.path).isFile()) {
        return { ...candidate, path: path.resolve(candidate.path) };
      }
    } catch {
      // Continue to the next candidate.
    }
  }
  return null;
}

export function runProcess(executable, args = [], options = {}) {
  const platform = options.platform ?? process.platform;
  const isCommandScript = platform === "win32" && /\.(cmd|bat)$/i.test(executable);
  const command = isCommandScript ? process.env.ComSpec ?? "cmd.exe" : executable;
  const commandArgs = isCommandScript ? ["/d", "/c", "call", executable, ...args] : args;
  const result = (options.spawn ?? spawnSync)(command, commandArgs, {
    cwd: options.cwd,
    env: options.env ?? process.env,
    encoding: "utf8",
    timeout: options.timeout ?? 20_000,
    windowsHide: true
  });
  return {
    ok: !result.error && result.status === 0,
    exitCode: result.status,
    stdout: String(result.stdout ?? "").trim(),
    stderr: String(result.stderr ?? "").trim(),
    error: result.error?.message ?? null
  };
}

export function commandCheck({
  component,
  category,
  required,
  discovery,
  args = ["--version"],
  remediation,
  runner = runProcess,
  versionParser = (output) => output.split(/\r?\n/, 1)[0],
  versionValidator = () => true
}) {
  if (!discovery) {
    return {
      component,
      category,
      status: required ? STATUS.FAIL : STATUS.NOT_INSTALLED,
      required,
      version: null,
      executable: null,
      source: null,
      error: "Executable was not found.",
      remediation
    };
  }
  const execution = runner(discovery.path, args);
  if (!execution.ok) {
    return {
      component,
      category,
      status: required ? STATUS.FAIL : STATUS.WARNING,
      required,
      version: null,
      executable: discovery.path,
      source: discovery.source,
      error: execution.error ?? execution.stderr ?? `Version command exited ${execution.exitCode}.`,
      remediation
    };
  }
  const version = versionParser(execution.stdout);
  if (!versionValidator(version)) {
    return {
      component,
      category,
      status: required ? STATUS.FAIL : STATUS.WARNING,
      required,
      version,
      executable: discovery.path,
      source: discovery.source,
      error: `Unsupported version: ${version}`,
      remediation
    };
  }
  return {
    component,
    category,
    status: STATUS.PASS,
    required,
    version,
    executable: discovery.path,
    source: discovery.source,
    error: null,
    remediation: null
  };
}

function pythonCheck({
  component,
  category,
  required,
  pythonPath,
  code,
  remediation,
  runner,
  source = "project .venv"
}) {
  if (!pythonPath) {
    return {
      component,
      category,
      status: required ? STATUS.FAIL : STATUS.NOT_INSTALLED,
      required,
      version: null,
      executable: null,
      source: null,
      error: "Python interpreter was not found.",
      remediation
    };
  }
  const execution = runner(pythonPath, ["-c", code]);
  if (!execution.ok) {
    const missing = /ModuleNotFoundError|No module named/.test(execution.stderr);
    return {
      component,
      category,
      status: required ? STATUS.FAIL : missing ? STATUS.NOT_INSTALLED : STATUS.WARNING,
      required,
      version: null,
      executable: pythonPath,
      source,
      error: execution.stderr || execution.error || "Python check failed.",
      remediation
    };
  }
  let details;
  try {
    details = JSON.parse(execution.stdout);
  } catch {
    return {
      component,
      category,
      status: required ? STATUS.FAIL : STATUS.WARNING,
      required,
      version: null,
      executable: pythonPath,
      source,
      error: "Python check did not return valid JSON.",
      remediation
    };
  }
  return {
    component,
    category,
    status: STATUS.PASS,
    required,
    version: details.version ?? null,
    executable: pythonPath,
    source,
    error: null,
    remediation: null,
    details
  };
}

export function summarizeChecks(checks) {
  const counts = Object.fromEntries(Object.values(STATUS).map((status) => [status, 0]));
  for (const check of checks) counts[check.status] += 1;
  const requiredFailures = checks.filter((check) => check.required && check.status === STATUS.FAIL);
  return {
    counts,
    required_failures: requiredFailures.length,
    exit_code: requiredFailures.length > 0 ? 1 : 0
  };
}

export function serializeReport(report) {
  return `${JSON.stringify(report, null, 2)}\n`;
}

export function ffmpegDiscoveries({ env = process.env, repoRoot, platform = process.platform }) {
  const projectToolDirectory = path.join(repoRoot, ".tools", "ffmpeg", "bin");
  const useProjectTools = env.SMARTSTORE_USE_PROJECT_TOOLS === "1";
  const directoryCandidates = [
    { value: env.SMARTSTORE_FFMPEG_DIR, source: "SMARTSTORE_FFMPEG_DIR" },
    ...(useProjectTools ? [{ value: projectToolDirectory, source: "configured project-local tools" }] : [])
  ];
  return {
    ffmpeg: discoverExecutable({
      name: "ffmpeg",
      explicitCandidates: [
        { value: env.SMARTSTORE_FFMPEG_PATH, source: "SMARTSTORE_FFMPEG_PATH" },
        ...directoryCandidates
      ],
      pathValue: env.PATH,
      platform
    }),
    ffprobe: discoverExecutable({
      name: "ffprobe",
      explicitCandidates: [
        { value: env.SMARTSTORE_FFPROBE_PATH, source: "SMARTSTORE_FFPROBE_PATH" },
        ...directoryCandidates
      ],
      pathValue: env.PATH,
      platform
    })
  };
}

function diskInfo(repoRoot) {
  try {
    const stats = fs.statfsSync(repoRoot);
    return {
      total_bytes: Number(stats.blocks) * Number(stats.bsize),
      free_bytes: Number(stats.bavail) * Number(stats.bsize)
    };
  } catch {
    return null;
  }
}

export function buildDoctorReport({
  scope = "all",
  repoRoot = process.cwd(),
  env = process.env,
  platform = process.platform,
  runner = runProcess
} = {}) {
  if (!new Set(["core", "video", "ai", "all"]).has(scope)) {
    throw new Error(`Unsupported scope: ${scope}`);
  }
  const includeVideo = scope === "video" || scope === "all";
  const includeAi = scope === "ai" || scope === "all";
  const checks = [];

  const standardDiscovery = (name, explicitCandidates = []) =>
    discoverExecutable({ name, explicitCandidates, pathValue: env.PATH, platform });

  checks.push(
    commandCheck({
      component: "git",
      category: "A. Repository core",
      required: true,
      discovery: standardDiscovery("git"),
      remediation: "Install Git and make it available on PATH.",
      runner
    }),
    commandCheck({
      component: "node",
      category: "A. Repository core",
      required: true,
      discovery: standardDiscovery("node", [{ value: process.execPath, source: "current Node process" }]),
      remediation: "Install Node.js 20 or newer.",
      runner,
      versionValidator: (version) => {
        const match = /^v?(\d+)(?:\.|$)/.exec(version);
        return match !== null && Number(match[1]) >= 20;
      }
    }),
    commandCheck({
      component: "npm",
      category: "A. Repository core",
      required: true,
      discovery: standardDiscovery("npm"),
      remediation: "Install npm with Node.js and make it available on PATH.",
      runner
    })
  );

  const venvPython = platform === "win32"
    ? path.join(repoRoot, ".venv", "Scripts", "python.exe")
    : path.join(repoRoot, ".venv", "bin", "python");
  const configuredPython = env.SMARTSTORE_PYTHON ? path.resolve(env.SMARTSTORE_PYTHON) : null;
  const projectPython = configuredPython ?? (fs.existsSync(venvPython) ? venvPython : null);
  const projectPythonSource = configuredPython ? "SMARTSTORE_PYTHON" : "project .venv";
  const pythonRuntime = pythonCheck({
    component: "project-python",
    category: "A. Repository core",
    required: true,
    pythonPath: projectPython,
    source: projectPythonSource,
    code: "import json,sys; print(json.dumps({'version': '.'.join(map(str,sys.version_info[:3])), 'isolated': sys.prefix != sys.base_prefix, 'supported': sys.version_info[:2] == (3,12), 'prefix': sys.prefix}))",
    remediation: "Run scripts/setup_environment.ps1 with a standard CPython 3.12 installation.",
    runner
  });
  pythonRuntime.source = projectPythonSource;
  if (pythonRuntime.status === STATUS.PASS && (!pythonRuntime.details.supported || (!configuredPython && !pythonRuntime.details.isolated))) {
    pythonRuntime.status = STATUS.FAIL;
    pythonRuntime.error = configuredPython
      ? "Configured SMARTSTORE_PYTHON must be CPython 3.12."
      : "Project Python must be an isolated CPython 3.12 virtual environment.";
    pythonRuntime.remediation = "Repair or recreate .venv manually with CPython 3.12; the bootstrap will not overwrite it.";
  }
  checks.push(pythonRuntime);
  checks.push(
    pythonCheck({
      component: "pip",
      category: "A. Repository core",
      required: true,
      pythonPath: projectPython,
      source: projectPythonSource,
      code: "import json,pip; print(json.dumps({'version': pip.__version__}))",
      remediation: "Run the environment bootstrap to install the pinned pip version.",
      runner
    }),
    pythonCheck({
      component: "pydantic",
      category: "A. Repository core",
      required: true,
      pythonPath: projectPython,
      source: projectPythonSource,
      code: "import json,pydantic; print(json.dumps({'version': pydantic.__version__}))",
      remediation: "Install requirements/core.lock.txt through the bootstrap script.",
      runner
    }),
    pythonCheck({
      component: "pytest",
      category: "A. Repository core",
      required: true,
      pythonPath: projectPython,
      source: projectPythonSource,
      code: "import json,pytest; print(json.dumps({'version': pytest.__version__}))",
      remediation: "Run the bootstrap with profile dev or cv.",
      runner
    })
  );
  const venvScripts = platform === "win32" ? path.join(repoRoot, ".venv", "Scripts") : path.join(repoRoot, ".venv", "bin");
  checks.push(
    commandCheck({
      component: "ruff",
      category: "A. Repository core",
      required: true,
      discovery: discoverExecutable({
        name: "ruff",
        explicitCandidates: [{ value: venvScripts, source: "project .venv" }],
        pathValue: "",
        platform
      }),
      remediation: "Run the bootstrap with profile dev or cv.",
      runner
    })
  );

  if (fs.existsSync(path.join(repoRoot, ".tools", "python-embed", "python.exe")) && !configuredPython) {
    checks.push({
      component: "portable-python",
      category: "A. Repository core",
      status: STATUS.WARNING,
      required: false,
      version: null,
      executable: path.join(repoRoot, ".tools", "python-embed", "python.exe"),
      source: "ignored project-local tool",
      error: "Portable Python exists but is not used by the project environment.",
      remediation: "Keep using .venv created from a standard CPython installation."
    });
  }

  if (includeVideo) {
    const discoveries = ffmpegDiscoveries({ env, repoRoot, platform });
    checks.push(
      commandCheck({
        component: "ffmpeg",
        category: "B. Video processing",
        required: true,
        discovery: discoveries.ffmpeg,
        args: ["-version"],
        remediation: "Install an FFmpeg Windows build linked by ffmpeg.org or configure SMARTSTORE_FFMPEG_DIR.",
        runner
      }),
      commandCheck({
        component: "ffprobe",
        category: "B. Video processing",
        required: true,
        discovery: discoveries.ffprobe,
        args: ["-version"],
        remediation: "Install FFprobe with FFmpeg or configure SMARTSTORE_FFMPEG_DIR.",
        runner
      })
    );
  }

  if (includeAi) {
    checks.push(
      pythonCheck({
        component: "opencv",
        category: "C. Future CV and AI inference",
        required: false,
        pythonPath: projectPython,
        source: projectPythonSource,
        code: "import json,cv2; print(json.dumps({'version': cv2.__version__}))",
        remediation: "Run the bootstrap with profile cv when CV work begins.",
        runner
      }),
      pythonCheck({
        component: "pytorch-project",
        category: "C. Future CV and AI inference",
        required: false,
        pythonPath: projectPython,
        source: projectPythonSource,
        code: "import json,torch; x=torch.tensor([1.,2.]); r={'version':torch.__version__,'cuda_build':torch.version.cuda,'cuda_available':torch.cuda.is_available(),'device_count':torch.cuda.device_count(),'cpu_tensor_sum':x.sum().item()}; r['gpu_names']=[torch.cuda.get_device_name(i) for i in range(torch.cuda.device_count())]; r['gpu_tensor_sum']=(torch.tensor([1.,2.],device='cuda')*2).sum().item() if torch.cuda.is_available() else None; print(json.dumps(r))",
        remediation: "PyTorch is intentionally not installed by P0-02; choose a verified CPU/CUDA build in a later AI task.",
        runner
      })
    );
    const systemPython = standardDiscovery("python");
    const systemTorch = pythonCheck({
      component: "pytorch-system-observation",
      category: "C. Future CV and AI inference",
      required: false,
      pythonPath: systemPython?.path ?? null,
      code: "import json,torch; x=torch.tensor([1.,2.]); r={'version':torch.__version__,'cuda_build':torch.version.cuda,'cuda_available':torch.cuda.is_available(),'device_count':torch.cuda.device_count(),'cpu_tensor_sum':x.sum().item()}; r['gpu_names']=[torch.cuda.get_device_name(i) for i in range(torch.cuda.device_count())]; r['gpu_tensor_sum']=(torch.tensor([1.,2.],device='cuda')*2).sum().item() if torch.cuda.is_available() else None; print(json.dumps(r))",
      remediation: "Do not use global Python packages as project dependencies; select and pin a project PyTorch build in a later AI task.",
      runner,
      source: "system Python outside project .venv"
    });
    if (systemTorch.status === STATUS.PASS) {
      systemTorch.status = STATUS.WARNING;
      systemTorch.error = "CPU/GPU tensor smoke test passed outside the project .venv; this is hardware evidence, not reproducible project readiness.";
      systemTorch.remediation = "Keep project PyTorch uninstalled until an AI task selects and pins a compatible build.";
    }
    checks.push(systemTorch);
    checks.push(
      commandCheck({
        component: "nvidia-gpu",
        category: "C. Future CV and AI inference",
        required: false,
        discovery: standardDiscovery("nvidia-smi"),
        args: ["--query-gpu=name,memory.total,driver_version", "--format=csv,noheader,nounits"],
        remediation: "GPU acceleration is optional; use CPU or install a supported NVIDIA driver manually.",
        runner,
        versionParser: (output) => output
      })
    );
    const torchProject = checks.find((check) => check.component === "pytorch-project");
    checks.push({
      component: "cuda-project",
      category: "C. Future CV and AI inference",
      status: torchProject?.details?.cuda_available ? STATUS.PASS : STATUS.OPTIONAL,
      required: false,
      version: torchProject?.details?.cuda_build ?? null,
      executable: projectPython,
      source: projectPythonSource,
      error: torchProject?.details?.cuda_available ? null : "Project PyTorch CUDA inference is not configured.",
      remediation: "Do not infer CUDA readiness from GPU detection; validate a chosen PyTorch build in a later AI task."
    });
  }

  const report = {
    schema_version: "1.0.0",
    generated_at: new Date().toISOString(),
    scope,
    repository_root: path.resolve(repoRoot),
    system: {
      platform: os.platform(),
      release: os.release(),
      architecture: os.arch(),
      cpu_model: os.cpus()[0]?.model?.trim() ?? null,
      logical_cpu_count: os.cpus().length,
      total_ram_bytes: os.totalmem(),
      free_ram_bytes: os.freemem(),
      project_disk: diskInfo(repoRoot)
    },
    checks
  };
  report.summary = summarizeChecks(checks);
  return report;
}

export function renderConsole(report) {
  const lines = [
    `SmartStore environment doctor (scope: ${report.scope})`,
    `Platform: ${report.system.platform} ${report.system.release} ${report.system.architecture}`
  ];
  let previousCategory = null;
  for (const check of report.checks) {
    if (check.category !== previousCategory) {
      lines.push("", check.category);
      previousCategory = check.category;
    }
    const requirement = check.required ? "required" : "optional";
    const version = check.version ? ` | ${check.version}` : "";
    const executable = check.executable ? ` | ${check.executable}` : "";
    lines.push(`[${check.status}] ${check.component} (${requirement})${version}${executable}`);
    if (check.error) lines.push(`  ${check.error}`);
    if (check.remediation) lines.push(`  Remediation: ${check.remediation}`);
  }
  lines.push(
    "",
    `Required failures: ${report.summary.required_failures}`,
    `Exit code: ${report.summary.exit_code}`
  );
  return `${lines.join("\n")}\n`;
}
