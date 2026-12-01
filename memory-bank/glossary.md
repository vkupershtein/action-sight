# Domain Glossary: ActionSight

Shared domain and architectural terms used across the codebase and Memory Bank.

- **Action**: A reusable prompt template (with optional `{{input}}` and parameter placeholders, hotkey, Web Access flag, and reasoning effort) or the protected built-in **Chat** action.
- **AI Execution**: The deep main-process module (`electron/ai-execution.ts`) that owns model routing, provider selection, credential resolution, streaming retries, multi-step Web Access tool/search loops, citation formatting, provider-scoped cancellation, and turn-1 Chat title generation.
- **Provider Adapter**: A concrete module (`electron/ai-provider-adapters.ts`) sitting at the provider seam that satisfies `ProviderAdapter`. ActionSight has two real production adapters: **OpenRouter** (API key, multi-candidate failover, two-pass search planning, task-model title generation) and **ChatGPT Plan** (OAuth bearer token, strict billing isolation with no failover, native `web_search`, prompt-word title fallback).
- **Request Route**: The resolved execution plan (`RequestRoute`) produced by `AiExecutionEngine.resolveRoute()` from a user-selected model or provider group (`chatgpt:*`, `openrouter/free`, `provider:<name>`, or a direct model ID).
- **Review Workspace**: The embedded main-window surface where streaming responses are reviewed, edited, continued in chat, or pasted back into the source application via Replace.
- **Web Access**: The single user-facing toggle that enables both web search and page/YouTube extraction (`fetch_web_page` and `fetch_youtube_transcript`), with provider-specific execution handled behind the provider seam.
- **Workflow Manager**: The desktop workflow module (`electron/workflow-manager.js`) responsible for hotkey capture, template selection, review-mode window lifecycle, SQLite interaction persistence, and clipboard paste-back — delegating all AI execution to **AI Execution**.
