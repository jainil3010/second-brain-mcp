# Contributing to Second Brain MCP

Thanks for wanting to help. This project is solo-maintained right now — every PR matters.

## Ground rules

- **Be kind.** See [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md). Harassment gets you banned immediately, no second chance.
- **MIT license.** By contributing, you agree your contributions are licensed under MIT. No CLA, no copyright assignment.
- **Small, focused PRs win.** A 50-line PR with tests gets merged in a day. A 500-line refactor stalls.

## Dev setup

```bash
git clone https://github.com/secondbrain-mcp/secondbrain-mcp.git
cd secondbrain-mcp
pnpm install
pnpm -r test
```

If tests pass, you're ready. If not, open an issue with the error — that's already a contribution.

## What we need most

In rough order of leverage:

1. **New content extractors.** Reddit, YouTube (via transcript), Substack, Mastodon, Bluesky, PDF. Each one is ~50 lines in `packages/backend/src/extract/` + a test. This is the best first issue — self-contained, visible, ships fast.
2. **iOS native share extension.** Swift ShareViewController target + Flutter method channel + App Groups. Biggest quality-of-life win for iOS users.
3. **Semantic search.** `sqlite-vec` + local ONNX embedding model (MiniLM-L6-v2). Opt-in via env flag.
4. **Chrome / Firefox extension.** Desktop "save to brain" button with right-click menu.
5. **Docs.** Every confusing README section you fix is a new contributor retained.

Check the [Issues tab](https://github.com/secondbrain-mcp/secondbrain-mcp/issues) for `good first issue` and `help wanted` labels.

## Before you open a PR

- [ ] `pnpm -r test` passes
- [ ] `pnpm -r typecheck` passes
- [ ] `pnpm -r build` passes
- [ ] New routes have tests
- [ ] Security-sensitive changes (auth, SSRF, sanitization) have adversarial tests
- [ ] No new environment variables without a default + a line in `.env.example`
- [ ] README updated if user-visible behavior changed

## Code style

- TypeScript strict mode. No `any` without a comment explaining why.
- Prefer named exports. Default exports only for framework entry points.
- Comments explain *why*, not *what*. Name variables so the "what" is obvious.
- One concept per test. Prefer many small tests over big combined ones.
- Use `zod` for any user-provided data. No unchecked inputs.

## Commit messages

[Conventional commits](https://www.conventionalcommits.org/) lite:
- `feat: add reddit extractor`
- `fix: handle timeout in article-extractor gracefully`
- `docs: clarify HTTPS setup on home networks`
- `chore: bump @modelcontextprotocol/sdk to 1.1`
- `test: add ssrf IPv6 ULA coverage`
- `refactor: extract shared signing helpers`

No BREAKING CHANGE footers until we hit v1.0.

## Extractor contract

If you're adding a content extractor (the best first-contribution path), it should look like this:

```typescript
// packages/backend/src/extract/reddit.ts
import type { ExtractResult } from "./index.js";

export function canHandle(url: URL): boolean {
  return /reddit\.com$/.test(url.hostname);
}

export async function extractReddit(url: URL): Promise<ExtractResult> {
  // Fetch public .json endpoint (no auth needed), parse post + top N comments,
  // return as text_extracted with title + author + published_at populated.
}
```

Then:
1. Register it in `packages/backend/src/extract/index.ts` (add to the `handlers` list).
2. Add a test in `packages/backend/test/extract-reddit.test.ts` with a mocked fetch.
3. Document the new source in the README feature list.

Extraction MUST route through the SSRF guard. Do not bypass.

## Reporting security issues

**Do not open a public issue.** Email `security@secondbrain-mcp.dev` (or the maintainer's listed contact). We'll respond within 72 hours.

Scope: anything in the backend that lets an unauthenticated attacker read data or execute code. SSRF bypasses. Auth bypasses. Injection. Out of scope: DoS via CPU-heavy extraction on a public instance (use rate limiting + CDN).

## Releasing (maintainers only)

```bash
pnpm -r test
# Bump versions in:
#   package.json (root — just a version field)
#   packages/backend/package.json
#   packages/mcp-server/package.json
# Make sure they match.
git tag v0.1.0
git push origin v0.1.0
```

CI publishes npm + ghcr.io Docker images + GitHub Release notes automatically.

## Getting stuck

Open a [Discussion](https://github.com/secondbrain-mcp/secondbrain-mcp/discussions) rather than an issue if you're not sure whether something is a bug. Discussions are searchable and help future contributors.

Thanks again. Ship something people want.
