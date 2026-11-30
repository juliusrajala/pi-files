import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { captureChanges } from "../src/orcha/capture.ts";

const exec = promisify(execFile);
async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "orcha-capture-")));
  const cwd = join(root, "checkout"),
    outputDirectory = join(root, "output");
  await mkdir(cwd);
  await mkdir(outputDirectory);
  const git = async (args: string[]) =>
    (await exec("git", ["-C", cwd, ...args])).stdout.trim();
  await git(["init", "--quiet", "--initial-branch=main"]);
  await writeFile(join(cwd, "tracked.txt"), "original\n");
  await git(["add", "."]);
  await git([
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "--quiet",
    "-m",
    "base",
  ]);
  const baseRevision = await git(["rev-parse", "HEAD"]);
  const options = {
    cwd,
    outputDirectory,
    baseRevision,
    maximumBytes: 1024 * 1024,
    signal: AbortSignal.timeout(10000),
  };
  return {
    root,
    cwd,
    outputDirectory,
    git,
    options,
    patch: join(outputDirectory, "change.patch"),
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}

test("no-change capture creates an empty artifact without a local commit", async () => {
  const f = await fixture();
  try {
    assert.deepEqual(await captureChanges(f.options), {
      artifact: "change.patch",
      bytes: 0,
    });
    assert.equal((await readFile(f.patch)).byteLength, 0);
    assert.equal(await f.git(["rev-parse", "HEAD"]), f.options.baseRevision);
  } finally {
    await f.cleanup();
  }
});

test("capture packages edits, deletions and binary files for the host importer", async () => {
  const f = await fixture();
  try {
    const marker = join(f.root, "hook-ran");
    const hook = join(f.cwd, ".git", "hooks", "post-commit");
    await writeFile(hook, `#!/bin/sh\ntouch '${marker}'\n`);
    await chmod(hook, 0o700);
    await rm(join(f.cwd, "tracked.txt"));
    const binary = Buffer.from([0, 255, 1, 128]);
    await writeFile(join(f.cwd, "binary.dat"), binary);
    await writeFile(join(f.cwd, "new.txt"), "worker change\n");
    const artifact = await captureChanges(f.options);
    assert.equal(artifact.bytes, (await lstat(f.patch)).size);
    assert.ok(artifact.bytes > 0);
    await assert.rejects(lstat(marker));
    assert.equal(await f.git(["rev-list", "--count", "HEAD"]), "2");
    const consumer = join(f.root, "publication");
    await exec("git", ["clone", "--quiet", "--no-hardlinks", f.cwd, consumer]);
    await exec("git", [
      "-C",
      consumer,
      "checkout",
      "--quiet",
      "--detach",
      f.options.baseRevision,
    ]);
    await exec("git", [
      "-C",
      consumer,
      "-c",
      "user.name=Host",
      "-c",
      "user.email=host@example.invalid",
      "am",
      f.patch,
    ]);
    assert.deepEqual(await readFile(join(consumer, "binary.dat")), binary);
    assert.equal(
      await readFile(join(consumer, "new.txt"), "utf8"),
      "worker change\n",
    );
    await assert.rejects(lstat(join(consumer, "tracked.txt")));
  } finally {
    await f.cleanup();
  }
});

test("an oversized patch cannot replace the previous artifact", async () => {
  const f = await fixture();
  try {
    await writeFile(f.patch, "previous artifact");
    await writeFile(join(f.cwd, "tracked.txt"), "changed\n");
    await assert.rejects(
      captureChanges({ ...f.options, maximumBytes: 1 }),
      /byte limit/,
    );
    assert.equal(await readFile(f.patch, "utf8"), "previous artifact");
  } finally {
    await f.cleanup();
  }
});

test("artifact replacement does not follow a worker-created symlink", async () => {
  const f = await fixture();
  try {
    const target = join(f.root, "do-not-overwrite");
    await writeFile(target, "untouched");
    await symlink(target, f.patch);
    await captureChanges(f.options);
    assert.equal(await readFile(target, "utf8"), "untouched");
    assert.equal((await lstat(f.patch)).isSymbolicLink(), false);
  } finally {
    await f.cleanup();
  }
});

test("invalid bases and cancellation cannot produce a completed artifact", async () => {
  const f = await fixture();
  try {
    await assert.rejects(
      captureChanges({ ...f.options, baseRevision: "not-a-commit" }),
      /base revision/,
    );
    await assert.rejects(
      captureChanges({ ...f.options, baseRevision: "b".repeat(40) }),
      /Git capture/,
    );
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      captureChanges({ ...f.options, signal: controller.signal }),
    );
    await assert.rejects(lstat(f.patch));
  } finally {
    await f.cleanup();
  }
});
