import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { runCommand } from "./harness-smoke-lib.ts";
import { RELEASE_STATUS } from "./qa-live-release.ts";

const source = readFileSync(new URL("../.github/workflows/release-local-qa.yml", import.meta.url), "utf8");
const workflow = parse(source);
const script = workflow.jobs["release-local-qa"].steps[0].with.script as string;
const repository = { full_name: "Lykhoyda/ask-llm" };
// Release and ordinary PR head fields from GitHub PRs #488 and #491, respectively.
const release = {
  title: "chore: version packages",
  base: { ref: "main", repo: repository },
  head: { ref: "changeset-release/main", sha: "331f04819cf2e13f35ba01d025db3f82d9483129", repo: repository },
};
const ordinary = {
  ...release,
  title: "chore(qa): add local subscription smoke profiles",
  head: {
    ref: "inf/build-the-local-live-qa-stage-yarn-qa-live-671a",
    sha: "c0ad93b815a4a6a4b9edcec3c3f96e0be99402c8",
    repo: repository,
  },
};
const mark = { context: RELEASE_STATUS, state: "success" };

type Status = typeof mark;

async function check(pullRequest: typeof release, pages: Status[][]) {
  const core = { info: vi.fn(), setFailed: vi.fn() };
  const listCommitStatusesForRef = vi.fn();
  const iterator = vi.fn(async function* () {
    for (const data of pages) yield { data };
  });
  await runInNewContext(`(async () => {\n${script}\n})()`, {
    core,
    context: { repo: { owner: "Lykhoyda", repo: "ask-llm" }, payload: { pull_request: pullRequest } },
    github: { rest: { repos: { listCommitStatusesForRef } }, paginate: { iterator } },
  });
  return { core, iterator, listCommitStatusesForRef };
}

// ADR-211 requires a pass on the release head and a read-only CI verifier.
describe("Version Packages CI verification", () => {
  it.each([
    ordinary,
    { ...ordinary, title: release.title },
    { ...release, head: { ...release.head, repo: { full_name: "fork/ask-llm" } } },
  ])("passes $head.repo.full_name:$head.ref without reading statuses", async (pullRequest) => {
    const { core, iterator } = await check(pullRequest, []);
    expect(core.setFailed).not.toHaveBeenCalled();
    expect(iterator).not.toHaveBeenCalled();
  });

  it("looks beyond unrelated contexts on the exact release head, even after a title edit", async () => {
    const { core, iterator, listCommitStatusesForRef } = await check({ ...release, title: "Release review" }, [
      [{ context: "ci/build", state: "success" }],
      [mark],
    ]);
    expect(iterator).toHaveBeenCalledExactlyOnceWith(listCommitStatusesForRef, {
      owner: "Lykhoyda",
      repo: "ask-llm",
      ref: release.head.sha,
      per_page: 100,
    });
    expect(core.setFailed).not.toHaveBeenCalled();
    expect(core.info).toHaveBeenCalledWith(`Full local QA passed on ${release.head.sha}.`);
  });

  it.each([
    { name: "no mark", pages: [[]] },
    { name: "unrelated success", pages: [[{ context: "ci/build", state: "success" }]] },
    ...["pending", "failure", "error"].map((state) => ({
      name: `newer ${state} supersedes success`,
      pages: [[{ context: mark.context.toUpperCase(), state }, mark]],
    })),
  ])("fails closed with $name", async ({ pages }) => {
    const { core } = await check(release, pages);
    expect(core.setFailed).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(release.head.sha));
    expect(core.info).not.toHaveBeenCalled();
  });
});

it("rejects a core-only release mark before discovering the checkout or GitHub CLI", async () => {
  const result = await runCommand(process.execPath, ["scripts/qa-live.ts", "--core", "--post-status"], { env: {} });
  expect(result.exitCode).toBe(2);
  expect(result.stderr).toContain("needs the full profile to post a pass mark");
});
