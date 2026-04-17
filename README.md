# Replayright

Replayright is a CLI that records real browser flows with Playwright codegen,
publishes them onto the selected git branch, and replays them later against
the recorded URL or an override URL.

Replayright should usually be run from the target project root, or with
`--project /path/to/project`. The only project-specific setting in v1 is the
git remote name, which defaults to `origin`.

## Commands

```bash
replayright record "name" "https://example.com"
replayright replay "name"
replayright replay "name" "https://override.example.com"
replayright record --remote upstream "name" "https://example.com"
replayright --help
```

## Development

```bash
pnpm install
pnpm test
pnpm build
```
