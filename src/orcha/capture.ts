import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { lstat, realpath, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

export type ChangeArtifact = { artifact: "change.patch"; bytes: number };
export type CaptureOptions = {
  cwd: string;
  baseRevision: string;
  outputDirectory: string;
  maximumBytes: number;
  signal: AbortSignal;
};
const safeGit = [
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "core.fsmonitor=false",
];

/** Local packaging only. No remotes, credentials, pushes, or PR operations. */
export async function captureChanges(
  options: CaptureOptions,
): Promise<ChangeArtifact> {
  if (!/^[0-9a-f]{40}$/.test(options.baseRevision))
    throw new Error("Invalid capture base revision.");
  if (
    !Number.isSafeInteger(options.maximumBytes) ||
    options.maximumBytes < 1 ||
    options.maximumBytes > 64 * 1024 ** 3
  )
    throw new Error("Invalid patch byte limit.");
  options.signal.throwIfAborted();
  for (const path of [options.cwd, options.outputDirectory]) {
    if (
      resolve(path) !== path ||
      (await realpath(path)) !== path ||
      !(await lstat(path)).isDirectory()
    )
      throw new Error("Capture directories must be real absolute directories.");
  }
  const metadata = await lstat(join(options.cwd, ".git"));
  if (!metadata.isDirectory() || metadata.isSymbolicLink())
    throw new Error("Capture requires a standalone Git checkout.");
  async function git(args: string[], allowDirty = false): Promise<number> {
    const child = spawn("git", [...safeGit, ...args], {
      cwd: options.cwd,
      signal: options.signal,
      stdio: "ignore",
    });
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    if (code !== 0 && !(allowDirty && code === 1))
      throw new Error("Local Git capture failed.");
    return code ?? 1;
  }
  await git(["rev-parse", "--verify", `${options.baseRevision}^{commit}`]);
  await git(["merge-base", "--is-ancestor", options.baseRevision, "HEAD"]);
  await git(["add", "--all"]);
  if ((await git(["diff", "--cached", "--quiet"], true)) === 1) {
    await git([
      "-c",
      "user.name=Agent Orchestrator",
      "-c",
      "user.email=agent-orchestrator@localhost",
      "commit",
      "--quiet",
      "--no-verify",
      "--no-gpg-sign",
      "-m",
      "Agent changes",
    ]);
  }
  const temporary = join(
    options.outputDirectory,
    `.orcha-patch-${randomUUID()}.tmp`,
  );
  try {
    const child = spawn(
      "git",
      [
        ...safeGit,
        "format-patch",
        "--stdout",
        "--no-ext-diff",
        "--no-textconv",
        "--binary",
        `${options.baseRevision}..HEAD`,
      ],
      {
        cwd: options.cwd,
        signal: options.signal,
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
    const exited = new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    void exited.catch(() => {});
    let bytes = 0;
    const bounded = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        bytes += chunk.byteLength;
        callback(
          bytes > options.maximumBytes
            ? new Error("Captured patch exceeds its byte limit.")
            : null,
          chunk,
        );
      },
    });
    try {
      const output = createWriteStream(temporary, {
        flags: "wx",
        mode: 0o600,
      });
      await pipeline(child.stdout, bounded, output, { signal: options.signal });
      if ((await exited) !== 0) throw new Error("Patch export failed.");
      options.signal.throwIfAborted();
      await rename(temporary, join(options.outputDirectory, "change.patch"));
      return { artifact: "change.patch", bytes };
    } catch (error) {
      child.kill("SIGKILL");
      await exited.catch(() => {});
      throw error;
    }
  } finally {
    await rm(temporary, { force: true });
  }
}
