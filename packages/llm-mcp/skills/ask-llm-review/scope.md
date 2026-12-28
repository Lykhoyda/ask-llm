# Collect the changes under review

Every Ask LLM review skill collects its changes with this one step. Do not assemble a diff by hand with `git diff`: that misses committed work and skips the secret-name filter.

## Run the step

Run it from anywhere inside the repository under review.

- **Claude Code:** use the `node …/scripts/review-diff.mjs` command the skill names.
- **Other hosts:** run `ask-llm review-diff`. If `ask-llm` is not on the PATH, run `npx -y --package @ask-llm/mcp@latest ask-llm review-diff`. If the answer is `unsupported command`, stop and say this Ask LLM is too old for the workflow and `npm install -g @ask-llm/mcp` updates it.

Choose the range from what the user asked for:

| The user asked for | Add |
|---|---|
| A review, with no range named | nothing: every commit since the merge base with the default branch, plus staged, unstaged and untracked files |
| A review against a named branch, tag or commit | `--base <ref>` |
| Only uncommitted or working-tree changes | `--uncommitted`: staged, unstaged and untracked files |
| Only staged changes | `--staged` |

Git pathspecs after `--` narrow the files, relative to the repository root: `-- packages/api ':!*.lock'`.

## Use the result

The command prints a summary and the path of a private temporary file that holds the diff. It does not change the repository or its index.

1. If the command fails, report its error and stop. Do not fall back to a smaller range.
2. If it says `Nothing to review in this range`, tell the user that, with the range and any skipped files, and stop.
3. Read the diff from the `Diff:` path and send the reviewer that diff. If you hand over to a reviewer agent, give it the path and the whole summary.
4. Do not open, quote or send the files listed as skipped. Their names suggest secrets; the check reads names, not contents.
5. Start the answer with the reviewed range, any `Note:` line, and every skipped file by name. Say `none` when nothing was skipped. If you leave out part of the diff for size, say which files.
