# Active Context: PromptCatcher

## Current Focus
- Shipping an AI-callable `web_fetch` capability that lets Vercel AI SDK tool loops open one public webpage, extract readable content, convert it to Markdown, and feed that result back into the same response pass.

**Last Updated**: August 1, 2026

## Active Task
- [x] Add `enable_web_fetch` / `enableWebFetch` to template persistence, normalization, sync payloads, import/export, renderer state, and `llm-request` payloads.
- [x] Add a dedicated main-process web fetch stack with `web-fetch-tool` and `web-page-extractor`.
- [x] Integrate AI SDK multi-step tool execution so `fetch_web_page` can run inside the final answer pass.
- [x] Add renderer toggles and tool metadata chips for Web Fetch.
- [x] Add targeted tests for extractor behavior, workflow tool exposure, and persistence/import-export.
- [ ] Run a final full-project lint/test pass when Electron runner constraints allow it.

## Current Product State
- **Stable Core**: Fully cross-platform on Windows and macOS. Direct streaming via OpenRouter and Vercel AI SDK.
- **Unified Review Workspace**: Single-window chat/review surface with support for attachments, reasoning efforts, pre-send inputs, screenshot mode, web search, and public-page web fetch.
- **Google Drive Sync (V2)**: Bidirectional row-level template and history synchronization using a local SQLite JSON snapshot engine and appDataFolder event logs.
- **Resilient Storage**: Normalized SQLite timestamps, FTS5 virtual table indexing for history search, and tombstones for synced deletions.

## Current Priorities & Risks
1. **Web Fetch Safety**: Keep URL policy locked to public `http`/`https` pages and block localhost, loopback, private IP literals, and non-web schemes.
2. **Tool Loop Stability**: Preserve the existing web-search planning pass while allowing `fetch_web_page` multi-step execution in the final answer pass.
3. **Maintain Sync Reliability**: Ensure the new template capability flag replicates cleanly across import/export and Google Drive sync flows.

## Next Steps
1. Run final verification over the changed suites and linting surface.
2. Monitor for any extraction quality gaps on complex JS-rendered public pages and expand sanitizer rules only when needed.
