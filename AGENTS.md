# Palette

- Product and brand name: **Palette**; keep public API names such as `initKomo` as deprecated aliases.
- Package, CLI, API and tests: `packages/komo/`. Marketing website: `packages/komo-site/`. Node 22.12+, pnpm.
- Root scripts: `pnpm build` (site), `pnpm typecheck`, `pnpm test`, `pnpm size`, `pnpm dev` (site), `pnpm dev:api`. PR workflow `.github/workflows/ci.yml` covers build, typecheck, size, package tests and the sharded Node + Postgres suite.
- Keep browser bundle costs within the measured budgets (`pnpm size`). CLI-only code must not enter browser bundles.
- Never open the native EyeDropper from tests, scripts or browser QA: on macOS it starts the system colour sampler and takes over the pointer. Tests get a stub from `packages/komo/test/setup-no-eyedropper.ts`; launch any other automated Chrome with `--disable-blink-features=EyeDropperAPI` and check only that the eyedropper button renders and calls the stub.
- Never commit credentials, local databases, generated bundles or npm tarballs. Preserve API authentication, project boundaries, quotas and data compatibility.
- Work on a feature branch with a PR; never merge without approval. Package-only changes: verify the packed artifact locally on Boat (no Cloudflare credentials or deployed preview needed). Website changes: verify locally on Boat; upload a deployed preview only when asked, as a preview version of the existing `komo-site` Worker, never Cloudflare Pages. Validate on Boat; hosted CI is not a delivery gate.

## Linear tracking

- Linear is the source of truth for project work. Follow `linear-discipline` and `linear-setup`; authenticate with the official Linear MCP before reads or writes. Search for `komo`, `Komo` and `https://github.com/tjcages/komo` before creating a project or issue, and get the skill's approvals before extending an existing project.
- Team **Off-brand** (`OFF`), ID `7c1223a3-ebb1-42a3-9ba7-5f0a4a776933`. Project: [komo](https://linear.app/off-brand-studio/project/komo-9f81aa4f25a3), ID `c75f51ee-3d39-43ad-b561-0034122e8d09`.
- Milestones: Release readiness (`e4bb27cb-3cc8-4d77-aae3-b07e22e0e7f6`), Launch assets (`8966e200-be31-4a49-9f02-63984259aebc`), Beta rollout (`f4765f25-5c00-4b5b-b901-522f404ffd29`). Track them separately: merged code, published packages, deployed docs and approved announcements are distinct milestones.
- Read `docs/launch/readiness.md` and the [product guide](https://linear.app/off-brand-studio/document/komo-product-and-beta-launch-guide-6baf97d909c4). Active work is In Progress, delivered work awaiting acceptance is In Review, Done only with evidence; close the loop with evidence or an explicit blocker before ending work.
- Never post social content or merge a pull request without the owner's approval.

## Launch film

- Render source lives in `tools/launch-video/remotion`, a Remotion project outside the package workspace; keep recording dependencies out of the npm package and production browser runtime. Rendering and preview commands are in its README.
- Use fixture feedback and the existing site/product components. The agent edits code; Palette carries feedback. Keep that distinction visible.
- Rendered media stays in the sibling `../komo-promo/out/`, outside Git.
