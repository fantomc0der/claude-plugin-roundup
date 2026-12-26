# roundup: contributor instructions

roundup is a Claude Code plugin. It bundles a skill (`skills/roundup/`), a zero-dependency Node CLI (`bin/roundup`, source in `src/`), a mod (`hooks/register.tsx`), and role definitions (`agents/`). `SPECIFICATION.md` is the design; keep it current when behavior changes.

## Layout rules the plugin loader imposes

- This file lives in `.claude/`, not at the repo root. A root `CLAUDE.md` is not loaded by the plugin and makes `claude plugin validate` warn.
- `bin/` is on the Bash tool PATH while the plugin is enabled, which is how the skill calls `roundup` as a bare command.
- `skills/roundup/SKILL.md` becomes `/roundup:roundup`; `agents/*.md` become `roundup:<name>`.
- The mod has no Node APIs. Anything that needs a process goes through `$.process.run` with an absolute path under `$.plugin.root`.

## Working on it

- Run the plugin from the checkout: `claude --plugin-dir .` (hot reloads the mod on each turn in an interactive session).
- Validate before every commit: `npm run validate` (`claude plugin validate . --strict`).
- Unit tests: `npm test` (`node --test` over `tests/unit`, herdr is faked by `tests/fake-herdr/fake.mjs`).
- Mod tests: `npm run test:mod` (`claude plugin test .`).
- Type check: `npm run typecheck` (`tsc -p .`) against `types/vendor/claude-code.d.ts`, a copy of the engine's own declaration file. Refresh it after a Claude Code bump by copying `.claude-plugin/types/claude-code/index.d.ts`, which the engine writes beside the mod on an interactive `claude --plugin-dir .` load (that folder is gitignored), and bump `CLAUDE_CODE_VERSION` in `ci.yml` and `dependabot-fix.yml` and the install step in `claude-fix.yml` to match its first line.
- Real herdr end-to-end checks are manual: spawn a teammate with `-- --plugin-dir <this checkout>` so the mod loads in it. Never run them in CI.
- GitHub blocks `pull_request_target` on public repositories by default, and a blocked workflow fails at startup without notifying anyone; a `pull_request` run that Dependabot starts gets no secrets. `Dependabot Auto-Merge` (`dependabot-auto-merge.yml`) therefore sweeps the open Dependabot pull requests from `workflow_run`, `push`, and `schedule` events, which only run the copy of the workflow on `main`. It enables auto-merge on each one that is only patch and minor updates, and because the ruleset on `main` requires an up-to-date branch it merges `main` into each one that is behind. Do not move it back to a pull request trigger. `tests/unit/dependabot-sweep.test.mjs` runs its script against canned API responses with a stand-in `gh`; it needs `bash` and `jq` and is skipped where they are missing, except on CI's Ubuntu job. A change to its script needs a case there and a `dry_run` dispatch from the branch, which queues apart from the sweeps that change things: `gh workflow run dependabot-auto-merge.yml --ref <branch> -f dry_run=true`.
- `Dependency Maintenance` (`dependabot-fix.yml`) is the weekly fallback for Dependabot alerts that no Dependabot pull request is about to resolve. Claude opens one pull request from a `dependency-maintenance/scheduled-` branch. The last step turns on squash auto-merge for it, pinned to the head it read, but only when the pull request changes at least one file, nothing beyond `package.json`, `package-lock.json`, and workflow files, and carries no `skip-changelog` label. The sweep merges `main` into it whenever it falls behind. It resolves alerts only: outdated packages are Dependabot's version updates. The branch prefix is `MAINTENANCE_PREFIX` in both workflows, so change them together, and its `anthropics/claude-code-action` pin is the one `claude-review.yml` has. `tests/unit/dependabot-fix.test.mjs` runs the two shell steps around the model against the same stand-in `gh` (`tests/unit/workflow-steps.mjs`), and a change to either step needs a case there; the Claude step can only be tried with a manual run. GitHub disables scheduled workflows in a public repository after 60 days without repository activity; turn one back on with `gh workflow enable <file>`.

## Conventions

- Zero runtime dependencies. `typescript` is the only dev dependency.
- Mod rules the validator enforces: `$.env.get` takes string literals; a helper that receives the engine interface must be a top-level function declaration in `hooks/register.tsx`, never an import; guards on `tool.check` carry a `.catch` that still refuses.
- Every CLI subcommand prints one JSON document on stdout on success, and `{ "error": { "code", "message", "hint" } }` on stderr with exit 1 on failure (2 for usage, 3 for "spawned but not ready"). `read` and `doctor` print text.
- Every herdr invocation goes through `src/herdr.mjs`: argv arrays, never shell strings; strip `\r`; raise on `.error`.
- The CLI never closes a herdr object it did not create and never answers a startup dialog other than folder trust (and only with `--auto-trust`).
- Prose in markdown is never hard-wrapped; one paragraph is one line.
- Source comments describe current behavior, never the history of an edit.
- Do not touch whitespace on lines you are not otherwise changing. Do not run repo-wide formatters.
- Commit messages use conventional prefixes (`feat:`, `fix:`, `docs:`, `ci:`, `test:`, `chore:`).

## Versioning and release

- Versions move at release time, not per PR. A PR that changes what ships (`src/`, `bin/`, `hooks/` outside tests, `skills/`, `agents/`, `plugin.json`, `types/index.d.ts`) adds an entry to `changelog/unreleased.md` under a Keep a Changelog heading (`### Added`, `### Changed`, `### Fixed`); CI's `release-gate` job fails without one unless the PR carries the `skip-changelog` label.
- Each release has its own file, `changelog/<version>.md`, which is also the body of its GitHub release. `CHANGELOG.md` is only an index of them, and the release script is its only writer. Never edit a released version's file to add new work.
- `version` in `.claude-plugin/plugin.json`, `package.json`, and `package-lock.json` must match, and the newest file under `changelog/` must be for that version. `npm run check:release` verifies this locally and in CI.
- To release, on a clean, up-to-date `main` run `npm run release -- <major|minor|patch|x.y.z>` (`--dry-run` previews, `--local` only writes the files). It branches `release/vX.Y.Z`, bumps the three manifests, moves `changelog/unreleased.md` into `changelog/X.Y.Z.md`, runs the release check and the unit tests, opens the PR `chore: release vX.Y.Z`, turns on auto-merge, waits for it to land, and waits for the release to appear. After an interruption, run it again: it waits on a release PR that is still open, and a version that merged without being published is published before anything new is cut, whatever argument is given.
- Merging the release PR is what publishes: `release.yml` runs on `main` when a `changelog/<version>.md` changes, and `node scripts/release.mjs publish` tags the merge commit `vX.Y.Z` and creates the GitHub release if that version is not out yet. Nobody pushes a tag by hand. Starting the workflow from the Actions tab retries a publish that failed.
