import type { runCommand } from "./harness-smoke-lib.ts";

const repository = "repos/Lykhoyda/ask-llm";
export const RELEASE_STATUS = "ask-llm/local-qa";

export async function assertCleanReleaseCheckout(repo: string, head: string, git: typeof runCommand): Promise<void> {
  const options = { cwd: repo, timeoutMs: 10_000 };
  const commit = await git("git", ["rev-parse", "HEAD"], options);
  const status = await git("git", ["status", "--porcelain=v1", "--untracked-files=all"], options);
  if (commit.exitCode !== 0 || commit.stdout.trim() !== head || status.exitCode !== 0 || status.stdout !== "") {
    throw new Error("Local QA needs a clean checkout of the same release commit to post a pass mark.");
  }
}

export async function assertGitHubReleaseHead(head: string, gh: typeof runCommand): Promise<void> {
  const result = await gh(
    "gh",
    ["api", "--hostname", "github.com", `${repository}/git/ref/heads/changeset-release/main`, "--jq", ".object.sha"],
    { timeoutMs: 15_000 },
  );
  if (result.exitCode !== 0) {
    throw new Error(
      "Local QA needs GitHub CLI access to the Version Packages branch. Check gh authentication and retry.",
    );
  }
  if (result.stdout.trim() !== head) {
    throw new Error("Local QA needs the current Version Packages PR head to post a pass mark.");
  }
}

export async function postReleasePassStatus(head: string, gh: typeof runCommand): Promise<void> {
  const result = await gh(
    "gh",
    [
      "api",
      "--hostname",
      "github.com",
      "--method",
      "POST",
      `${repository}/statuses/${head}`,
      "--raw-field",
      `context=${RELEASE_STATUS}`,
      "--raw-field",
      "state=success",
      "--raw-field",
      "description=Full local subscription QA passed",
      "--silent",
    ],
    { timeoutMs: 15_000 },
  );
  if (result.exitCode !== 0) {
    throw new Error("Local QA could not confirm the GitHub pass mark. Check the commit status before trying again.");
  }
}
