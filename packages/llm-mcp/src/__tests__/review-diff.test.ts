// Intent: every review skill reviews the whole branch (commits since the merge base with the default branch, plus
// staged, unstaged and untracked files), says which range it used, and lists files skipped by secret-like name (ADR-228).
import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { PLUGIN_ROOT, readFile } from "./_helpers.js";

const SCRIPT = path.join(PLUGIN_ROOT, "scripts", "review-diff.mjs");
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "review-diff-")));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const env: NodeJS.ProcessEnv = {
  PATH: process.env.PATH,
  HOME: tmp,
  TMPDIR: tmp,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.com",
  CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT,
};
let repo: string;

const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, env, encoding: "utf8" });
const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  fs.writeFileSync(path.join(repo, file), text);
};
const commit = (message: string) => {
  git("add", "-A");
  git("commit", "-qm", message);
};

function parse(result: { status: number | null; stdout: string; stderr: string }) {
  const diffPath = /^Diff: (.+) \(\d+ bytes\)$/m.exec(result.stdout)?.[1];
  const skippedList = /^Skipped because their names suggest secrets:\n((?:- .*\n)*)/m.exec(result.stdout)?.[1] ?? "";
  return {
    ...result,
    range: /^Range: (.*)$/m.exec(result.stdout)?.[1],
    skipped: skippedList
      .split("\n")
      .filter(Boolean)
      .map((line) => line.slice(2)),
    diff: diffPath ? fs.readFileSync(diffPath, "utf8") : "",
  };
}

const review = (...args: string[]) =>
  parse(spawnSync(process.execPath, [SCRIPT, ...args], { cwd: repo, env, encoding: "utf8" }));

// main has one commit; the branch adds one commit; main then moves on without the branch.
beforeEach(() => {
  repo = fs.mkdtempSync(path.join(tmp, "repo-"));
  git("init", "-q", "-b", "main");
  write("app.ts", "export const app = 1;\n");
  write("old.ts", "export const old = 1;\n");
  commit("start");
  git("switch", "-qc", "feature");
  write("committed.ts", "export const committed = 1;\n");
  commit("feature work");
  git("switch", "-q", "main");
  write("main-only.ts", "export const mainOnly = 1;\n");
  commit("main moves on");
  git("switch", "-q", "feature");
});

describe("the reviewed range", () => {
  it("covers committed, staged, unstaged and untracked work, without the default branch's newer commits", () => {
    write("staged.ts", "export const staged = 1;\n");
    git("add", "staged.ts");
    write("app.ts", "export const app = 2;\n");
    write("new folder/ünt racked.ts", "export const untracked = 1;\n");
    const before = git("status", "--porcelain=v2");

    const result = review();

    expect(result.status, result.stderr).toBe(0);
    for (const line of ["committed = 1", "staged = 1", "app = 2", "untracked = 1"]) {
      expect(result.diff).toContain(`+export const ${line};`);
    }
    expect(result.diff).not.toContain("mainOnly");
    const base = git("merge-base", "main", "HEAD").slice(0, 12);
    expect(result.range).toBe(
      `1 commit since ${base} (merge base with main), plus staged, unstaged and untracked files`,
    );
    expect(result.stdout).toContain("Untracked files in the diff:\n- new folder/ünt racked.ts\n");
    expect(git("status", "--porcelain=v2"), "the user's index must not change").toBe(before);
  });

  it("covers the whole repository when it starts in a subfolder", () => {
    write("sub/inner.ts", "export const inner = 1;\n");
    write("top.ts", "export const top = 1;\n");
    const result = parse(spawnSync(process.execPath, [SCRIPT], { cwd: path.join(repo, "sub"), env, encoding: "utf8" }));
    expect(result.diff).toContain("committed = 1");
    expect(result.diff).toContain("+++ b/sub/inner.ts");
    expect(result.diff).toContain("+++ b/top.ts");
  });

  it("uses the remote's default branch before a local one of a common name", () => {
    git("branch", "trunk", "feature");
    git("remote", "add", "origin", repo);
    git("fetch", "-q", "origin");
    git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");
    write("later.ts", "export const later = 1;\n");
    commit("after trunk");

    const result = review();

    expect(result.range).toContain("(merge base with origin/trunk)");
    expect(result.diff).toContain("later = 1");
    expect(result.diff).not.toContain("committed = 1");
  });

  it("starts from a named base, and finds it on the remote when there is no local branch", () => {
    git("tag", "release");
    write("later.ts", "export const later = 1;\n");
    commit("after release");
    const tagged = review("--base", "release");
    expect(tagged.range).toContain("(merge base with release)");
    expect(tagged.diff).toContain("later = 1");
    expect(tagged.diff).not.toContain("committed = 1");

    git("update-ref", "refs/remotes/origin/develop", "release");
    expect(review("--base", "develop").range).toContain("(merge base with origin/develop)");
  });

  it("stops on a base it cannot compare instead of reviewing another range", () => {
    const missing = review("--base", "no-such-branch");
    expect(missing).toMatchObject({ status: 1, stdout: "" });
    expect(missing.stderr).toContain('"no-such-branch"');

    git("switch", "-q", "--orphan", "unrelated");
    write("alone.ts", "export const alone = 1;\n");
    commit("unrelated history");
    const unrelated = review("--base", "main");
    expect(unrelated).toMatchObject({ status: 1, stdout: "" });
    expect(unrelated.stderr).toContain("share no history");
  });

  it.each([
    ["main"],
    ["--base"],
    ["--base", ""],
    ["--base", "main", "--uncommitted"],
    ["--staged", "--uncommitted"],
    ["--unknown"],
  ])("rejects unclear arguments %j", (...args) => {
    expect(review(...args)).toMatchObject({ status: 2, stdout: "" });
  });

  it("leaves committed work out only when asked for uncommitted changes", () => {
    write("app.ts", "export const app = 2;\n");
    write("untracked.ts", "export const untracked = 1;\n");
    const result = review("--uncommitted");
    expect(result.range).toBe("uncommitted changes only (staged, unstaged and untracked files)");
    expect(result.diff).toContain("app = 2");
    expect(result.diff).toContain("untracked = 1");
    expect(result.diff).not.toContain("committed = 1");
  });

  it("says committed work is not included when no default branch exists", () => {
    git("branch", "-D", "main");
    write("app.ts", "export const app = 2;\n");
    const result = review();
    expect(result.range).toContain("uncommitted changes only");
    expect(result.stdout).toMatch(/^Note: No default branch was found, so committed work is NOT included\./m);
    expect(result.diff).toContain("app = 2");
  });

  it("reviews a repository that has no commits yet", () => {
    repo = fs.mkdtempSync(path.join(tmp, "empty-"));
    git("init", "-q", "-b", "main");
    write("first.ts", "export const first = 1;\n");
    expect(review().diff).toContain("first = 1");
  });

  it("names the range and leaves no temporary folder when nothing changed", () => {
    git("switch", "-q", "main");
    const folders = () => fs.readdirSync(tmp).filter((name) => name.startsWith("ask-llm-review-"));
    const before = folders();
    const result = review();
    expect(result.status).toBe(0);
    expect(result.range).toContain("0 commits since");
    expect(result.stdout).toContain("Nothing to review in this range.");
    expect(folders()).toEqual(before);
  });

  it("includes a staged version that differs from the file on disk", () => {
    write("app.ts", "export const app = 'staged bug';\n");
    git("add", "app.ts");
    write("app.ts", "export const app = 1;\n");
    const result = review();
    expect(result.diff).toContain("staged bug");
    expect(result.stdout).toContain("Staged versions that differ from disk: 1");
  });

  it("sees a same-size edit made in the same second as the last git command", () => {
    // Whole seconds, as git compares them: the file, its index entry and the index all carry one time.
    const second = Math.floor(Date.now() / 1000) - 5;
    const file = path.join(repo, "app.ts");
    fs.utimesSync(file, second, second);
    git("update-index", "--refresh");
    write("app.ts", "export const app = 2;\n");
    fs.utimesSync(file, second, second);
    fs.utimesSync(path.join(repo, ".git", "index"), second, second);
    // ctime cannot be set, so git must compare on mtime and size alone here.
    git("config", "core.trustctime", "false");
    expect(review().diff).toContain("app = 2");
  });

  it("includes a file removed from git but kept on disk", () => {
    git("rm", "-q", "--cached", "old.ts");
    const result = review();
    expect(result.diff).toMatch(/^diff --git a\/old\.ts b\/old\.ts\ndeleted file mode/m);
    expect(result.diff).toContain("-export const old = 1;");
  });

  it("covers only the index when asked for staged changes", () => {
    write("staged.ts", "export const staged = 1;\n");
    write(".env", "TOKEN=VALUE-staged\n");
    git("add", "staged.ts", ".env");
    write("app.ts", "export const app = 2;\n");
    write("untracked.ts", "export const untracked = 1;\n");
    const result = review("--staged");
    expect(result.range).toBe("staged changes only");
    expect(result.diff.match(/^diff --git .*$/gm)).toEqual(["diff --git a/staged.ts b/staged.ts"]);
    expect(result.skipped).toEqual([".env"]);
  });

  it("uses the remote copy of a named branch only when the local one is behind it", () => {
    git("update-ref", "refs/remotes/origin/main", "main");
    expect(review("--base", "main").range).toContain("(merge base with main)");

    git("update-ref", "refs/heads/main", "main~1");
    git("merge", "-q", "--no-edit", "origin/main");
    const behind = review("--base", "main");
    expect(behind.range).toContain("(merge base with origin/main)");
    expect(behind.diff).not.toContain("mainOnly");
    expect(review("--base", "main~0").range).toContain("(merge base with main~0)");

    git("update-ref", "refs/heads/main", "feature");
    git("commit", "-q", "--allow-empty", "-m", "ahead");
    expect(review("--base", "main").range).toContain("(merge base with main)");
  });

  // Codex's sandbox keeps .git read-only, and git writes an object even for an intent-to-add entry.
  it("reviews untracked files when .git is read-only", () => {
    write("untracked.ts", "export const untracked = 1;\n");
    git("config", "core.splitIndex", "true");
    git("update-index", "--split-index");
    const lock = (mode: string) => execFileSync("chmod", ["-R", mode, path.join(repo, ".git")]);
    lock("a-w");
    try {
      const result = review();
      expect(result.status, result.stderr).toBe(0);
      expect(result.diff).toContain("untracked = 1");
      expect(result.diff).toContain("committed = 1");
    } finally {
      lock("u+w");
    }
  });

  it("applies path filters and counts what they left out", () => {
    write("docs/guide.md", "words\n");
    const result = review("--", ":!docs/");
    expect(result.diff).toContain("committed = 1");
    expect(result.diff).not.toContain("guide.md");
    expect(result.stdout).toContain("Left out by the path filter: 1\n");
  });

  it("ignores the user's own diff settings", () => {
    git("config", "diff.noprefix", "true");
    git("config", "color.ui", "always");
    git("config", "diff.external", "false");
    expect(review().diff).toContain("+++ b/committed.ts\n");
  });
});

describe("files whose names suggest secrets", () => {
  // Made-up values; each marks one way a secret can enter a diff.
  it("keeps their contents out of the diff and lists every one", () => {
    git("switch", "-q", "main");
    write("deleted.pem", "VALUE-deleted\n");
    write("config/.env.old", "A=VALUE-renamed-1\nB=VALUE-renamed-2\nC=VALUE-renamed-3\n");
    commit("secrets on main");
    git("switch", "-qc", "secrets");
    write(".env", "TOKEN=VALUE-committed\n");
    git("rm", "-q", "deleted.pem");
    git("mv", "config/.env.old", "config/settings.txt");
    commit("secrets on the branch");
    write("Credentials.json", "VALUE-staged\n");
    git("add", "Credentials.json");
    write(".env", "TOKEN=VALUE-unstaged\n");
    write(".ssh/config", "VALUE-untracked\n");
    write("deploy/prod.env", "TOKEN=VALUE-suffix\n");
    write("ordinary.ts", "export const ordinary = 1;\n");

    const result = review();

    expect(result.status, result.stderr).toBe(0);
    expect(result.diff).toContain("ordinary = 1");
    expect(result.diff).not.toContain("VALUE-");
    expect(result.skipped).toEqual([
      ".env",
      ".ssh/config",
      "Credentials.json",
      "config/settings.txt (renamed from config/.env.old)",
      "deleted.pem",
      "deploy/prod.env",
    ]);
  });

  it("leaves out a staged secret that is gone from disk", () => {
    write(".env", "TOKEN=VALUE-staged-only\n");
    git("add", ".env");
    fs.rmSync(path.join(repo, ".env"));
    const result = review();
    expect(result.diff).not.toContain("VALUE-");
    expect(result.skipped).toEqual([".env"]);
  });

  it("still lists them when they are the only change", () => {
    git("switch", "-q", "main");
    write(".env", "TOKEN=VALUE-only\n");
    const result = review();
    expect(result.stdout).toContain("Nothing to review in this range.");
    expect(result.skipped).toEqual([".env"]);
  });
});

const portable = fs
  .readdirSync(path.join(PLUGIN_ROOT, "skills"))
  .filter((name) => /^ask-llm-.*review$/.test(name))
  .map((name) => `skills/${name}/SKILL.md`);
const reviewers = fs
  .readdirSync(path.join(PLUGIN_ROOT, "agents"))
  .filter((name) => name.endsWith("-reviewer.md"))
  .map((name) => `agents/${name}`);

describe("the command each review workflow names", () => {
  it("covers all ten review skills", () => expect(portable).toHaveLength(10));

  it.each([...portable, ...reviewers])("%s collects committed work", (file) => {
    const commands = [...readFile(file).matchAll(/`(node "\$\{CLAUDE_PLUGIN_ROOT\}\/[^`]*review-diff[^`]*)`/g)];
    expect(commands.length).toBeGreaterThan(0);
    for (const [, command] of commands) {
      const result = parse(spawnSync("/bin/sh", ["-c", command], { cwd: repo, env, encoding: "utf8" }));
      expect(result.diff, result.stderr).toContain("committed = 1");
    }
  });

  it("works as ask-llm review-diff on hosts without the plugin", () => {
    const [, command] = /run `(ask-llm review-diff)`/.exec(readFile("skills/ask-llm-review/scope.md")) ?? [];
    const args = command.split(" ").slice(1);
    const cli = path.join(PLUGIN_ROOT, "dist", "ask-llm.js");
    const run = (...extra: string[]) =>
      parse(spawnSync(process.execPath, [cli, ...args, ...extra], { cwd: repo, env, encoding: "utf8" }));
    expect(run().diff).toContain("committed = 1");
    expect(run("--base", "no-such-branch").status).toBe(1);
  });
});
