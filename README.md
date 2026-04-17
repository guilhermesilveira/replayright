# Replayright

Replayright is a CLI that records real browser flows with Playwright codegen,
publishes them onto the selected git branch, and replays them later against
the recorded URL or an override URL.

Replayright should usually be run from the target project root, or with
`--project /path/to/project`. The only project-specific setting in v1 is the
git remote name, which defaults to `origin`.

## Recording Triggers

`replayright record` can now start in a pre-record mode before Playwright
codegen opens. In that mode Replayright shows an in-page overlay with a
"Start recording" button, and the terminal also accepts `r` to start.

You can also hand Replayright a regex that matches either the full URL or the
absolute path:

```bash
replayright record --start-recording-manually "checkout" "https://example.com"
replayright record --start-recording-url '^/checkout(?:\\?.*)?$' "https://example.com"
replayright record --start-recording-url '^https://app.example.com/checkout(?:\\?.*)?$' "https://example.com"
```

For every recorded click, Replayright also commits the current DOM into
`dom/*.html` files next to the recording and inserts a comment above the click
statement that points at the captured DOM file.

## Commands

```bash
replayright record "name" "https://example.com"
replayright record --start-recording-manually "name" "https://example.com"
replayright record --start-recording-url '^/checkout$' "name" "https://example.com"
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
