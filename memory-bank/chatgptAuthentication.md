# ChatGPT Authentication

## Contract and module boundaries

- `electron/chatgpt-oauth-helper.js` owns PKCE, authorization parameters and the HTTP callback bound to `127.0.0.1` at `/chatgpt/callback`. Preserve that callback path across registrations; only the port varies. It returns the issued callback `client_id` and holds the browser response until session validation/storage completes.
- `electron/chatgpt-auth-client.js` is the shared OpenAI authentication HTTP adapter: bounded requests, sanitized structured errors, discovery/JWKS caching, RS256 ID-token verification, code exchange, refresh and revocation. No API key or client secret is required. Runtime verification accepts keys only from trusted discovery at the fixed OpenAI auth origin; untrusted JWT headers cannot select a URL.
- `electron/chatgpt-session-manager.js` orchestrates attempts, validation, active accounts, grant enforcement, refresh coordination and disconnect. Main-process callbacks broadcast sanitized state and cancel an active ChatGPT workflow before session changes. Workflow media tools retain the parent request's token rather than resolving a later account.
- `electron/chatgpt-account-store.js` owns encrypted account state. `electron/chatgpt-token-store.js` retains legacy storage helpers and stable host-URI generation/migration.

Sources: [registration](https://developers.openai.com/siwc/token-sharing-open-source/sign-in), [session lifecycle](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions), [token reference](https://developers.openai.com/siwc/token-sharing-open-source/token-reference).

## Registration and identity

- New accounts start with `client_id=dynamic_agent_client`, `agent_name_hint=PromptCatcher`, a stable `urn:uuid:<UUIDv4>` host ID, fresh state/nonce/PKCE, identity and plan-use scopes, and resource `https://api.openai.com/v1`.
- Read the issued `client_id` from the callback after validating state. Save the nonsecret pending registration before exchange, without changing the active identity. Failed code exchange can then restart OAuth using the retained issued ID instead of creating another registration.
- Returning authorization reuses its saved issued ID, omits `agent_name_hint`, and supplies retained identity hints when available. Reject a different returned client ID. Explicit Add another account starts dynamic registration without the old account's hints.
- ID tokens require RS256 signature verification, exact issuer `https://auth.openai.com`, matching audience/authorized party, expiration, nonce and subject. Returning identity must match the saved verified issuer/subject. Failed/missing/unsigned tokens never establish a connection.
- Browser success follows validated storage. Local errors and remote denial produce safe failure pages without remote HTML, credentials or sensitive URLs. A wrong-state callback gets HTTP 400 without consuming the legitimate pending attempt.
- Identity-only sign-in is represented separately from plan-use permission. Inference/model discovery require `chatgpt.tokens.use.direct`; explicit reconnect requests consent when needed.

## Persistence and lifecycle

- `chatgpt_accounts_encrypted` is one device-local settings row containing a versioned list of protected registrations, active/pending IDs, credentials, verified identity, grant/expiry metadata and per-account model preferences/cache. A credential rotation and its metadata are replaced atomically in one SQLite settings write through `safeStorage`.
- Legacy profile/session credentials are loaded as unverified and require reauthorization. A successful protected-state write clears superseded settings copies. The host ID remains separate and is never regenerated on sign-out/account switch.
- Existing bare UUIDv4 host values gain `urn:uuid:` while preserving their UUID. Already formatted identities remain unchanged.
- Cloud sync and manual export enumerate templates/interactions, not settings. Neither encrypted account state nor host identity is exported.
- Refreshes are serialized per renewable session, use the saved issued client ID/resource, preserve provider timing metadata and replace rotating refresh tokens. Temporary/network failures preserve credentials; documented terminal grant errors clear unusable tokens while retaining registration.
- Cancellation/supersession/timeouts abort exchange/verification and prevent late results from saving credentials or clearing newer attempts. Identity/account checks prevent a refresh from committing to a replaced session.
- Sign-out blocks new work, waits for an outstanding token rotation, revokes the latest refresh token via discovered `revocation_endpoint` with `token_type_hint=refresh_token`, and clears local credentials. Transient revocation failure is retried once; the UI explains unconfirmed remote revocation. Registration mapping remains available for reconnect.

## Renderer and discovery

- Preload `startChatGptAuth` accepts only account-selection options through main IPC. Tokens and ID-token hints never appear in status IPC.
- Settings shows real pending/cancel/sign-out state, validated email, saved account labels, Add another account, inference permission and actual error results. It does not invent a subscription tier.
- Model catalog entries use `{slug, displayName, supportedFeatures}`. Renderer IDs are `chatgpt:<slug>`; reading an `id` property was a separate defect that previously hid discovered models. Discard results from an obsolete account or discovery attempt.

## Web Access provider contract

- Web Access enables optional search for ChatGPT: the workflow bypasses OpenRouter's separate `prepare_web_search_context` planning pass and exposes the native `web_search` tool directly. The provider does not send a forced `tool_choice`; the model can answer without searching. OpenRouter retains its separate automatic planning/tool-selection pass before activating its web plugin. This matches the [Responses optional-search contract](https://developers.openai.com/api/docs/guides/tools-web-search).
- Search status is driven by execution signals rather than enabled capabilities. With SDK `includeRawChunks` enabled for ChatGPT streaming, the provider emits only native search event types and item IDs as raw parts. `response.web_search_call.searching` activates an ID; `response.web_search_call.completed` or its terminal `web_search_call` output item removes it. Initiation alone, metadata, reasoning and citations do not activate the label. The consumer deduplicates active IDs and emits `web-search` activity transitions, clearing the last active call on completion, error or stream termination.
- Workflow displays `Running web search...` for confirmed native activity and clears only that label on completion, preserving a newer fetch/reasoning status. OpenRouter retains `Preparing web search...` during planning, then shows Running when dispatching its search-enabled pass. Search availability and provider selection behavior are unchanged. The previous inferred-status fallback was removed after the user saw it for every Web Access request.
- Native search uses `{type: "web_search"}`. The user's live request confirmed that `web_search_preview` is rejected on this route.
- Local functions are grouped under `{type: "namespace", name: "promptcatcher", description, tools: [...]}`. Map SDK `inputSchema` to Responses `parameters` and preserve `strict` when provided.
- Replayed local calls carry `namespace: "promptcatcher"`. Tool results use the installed SDK's typed `output.value` rather than only legacy `result`. Streaming call arguments remain JSON strings for the SDK to parse/validate/execute.
- Remember output-item metadata so argument deltas share the actual call ID/name; deduplicate argument-done and item-done events for one call. Emit SDK V3 finish-reason objects. The integration regression performs one real SDK local-tool execution and a second Responses pass, asserting its tool result and final citation.
- [Native search documentation](https://developers.openai.com/api/docs/guides/tools-web-search), [route limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations), [namespace examples](https://developers.openai.com/api/docs/guides/tools).

## Attachment provider contract

- The installed SDK converts image/file content into file parts carrying `mediaType`. Prefer it over legacy `mimeType`; otherwise PNG screenshots are misclassified as generic files.
- Images use `{type: "input_image", image_url: "data:image/png;base64,..."}`. PDF/file items use `{type: "input_file", filename, file_data: "data:application/pdf;base64,..."}`. Do not send `mime_type`; it is not a Responses content-part property.
- Reuse `toDataUri` for binary/base64 file data and preserve existing data URIs. Tests send actual app attachment formats through the shared AI client and SDK, asserting image classification, exact data and absence of unsupported fields in both execution modes.
- The user observed the live `unknown_parameter` rejection before this correction. Live screenshot/PDF generation after the fix still requires a user retry. [Image contract](https://developers.openai.com/api/docs/guides/images-vision?api-mode=responses), [file contract](https://developers.openai.com/api/docs/guides/file-inputs).

## Reasoning and title generation contract

- The shared AI client accepts either provider's request-owned credential through `apiKey`. Auxiliary ChatGPT title generation must pass its OAuth token in that field; an additional `chatGptAccessToken` argument is not consumed. Use the selected `chatgpt:` model, preserving subscription isolation and the existing prompt-word fallback on failure.
- `buildGenerationProviderOptions` isolates ChatGPT's `providerOptions.chatgpt.reasoningEffort` from OpenRouter's extra-body controls. The ChatGPT provider forwards explicit effort levels and requests `reasoning.summary: "auto"`. Default, represented internally by legacy `none`, and unset/empty effort omit `reasoning.effort`; OpenRouter Default omits the entire reasoning parameter, including for Gemini. The UI explains that Default uses the model's default rather than disabling reasoning. Retain the `none` sentinel so explicit per-chat Default does not fall back to an action's configured effort. No model-name allowlist or rejection/retry mechanism is required.
- This supersedes the earlier explicit-none experiment after a live `gpt-6.1-sol` request returned `unsupported_value` for `reasoning.effort`. Its documented supported levels are low/medium/high/xhigh/max and its default is medium. The account-discovery contract does not guarantee a supported-effort list. Regressions replay the exact rejection through streaming and auxiliary generation, which now succeed without explicit effort. [Model documentation](https://developers.openai.com/api/docs/models/gpt-6.1-sol).
- Reasoning summaries are user-visible provider output. Map summary-text deltas and completion events using `item_id` and `summary_index`, close independent SDK reasoning parts, and pass them to the existing transient Thinking status. Legacy reasoning-text events remain accepted. Do not append summaries to assistant answer text. Some responses may supply no summary.
- SSE parsing buffers complete events, preserving an entire unfinished event across network reads rather than only its last line. Regression coverage includes every single split point in a summary event and a multi-summary CRLF stream delivered in seven-byte fragments.
- [Reasoning guide](https://developers.openai.com/api/docs/guides/reasoning), [stream events](https://developers.openai.com/api/reference/resources/responses/streaming-events). The ChatGPT route's restrictions do not forbid `reasoning`; model/account-specific acceptance remains subject to a live retry.

## Verification and limits

- Default reasoning follow-up: 230/230 tests pass, targeted lint/whitespace checks pass, and in-memory execution of the actual renderer confirms Default labels for both providers with legacy `none` and blank/null/unset effort. The exact rejection regression failed before the correction; live `gpt-6.1-sol` retry remains pending.
- Latest search-status checks: 230/230 tests pass, targeted ESLint and whitespace checks pass. Replayed native events pass through the actual provider/SDK/shared client/workflow status handler. Coverage includes no-search answers, later searches after preliminary text, duplicate/overlapping calls, missing search completion, stream errors/termination, OpenRouter planning versus execution and preservation of unrelated statuses. Live search-label timing remains a user retry check.
- Latest title/reasoning checks: 224/224 tests pass, targeted ESLint and whitespace checks pass. Endpoints are mocked; live subscriber title generation, visible summaries and effort support remain unverified.

- Final checks: 211/211 automated tests pass, targeted ESLint is clean, and the hidden Electron Settings verification passes. The final full test run and renderer launch required escalation because Windows sandbox restrictions blocked subprocess/Chromium IPC startup.

- `electron/__tests__/chatgpt-session-flow.test.js` uses actual OAuth/store/session modules, a real local HTTP callback, test RSA-signed tokens, a mocked OS encryption boundary and mocked OpenAI endpoints. It covers first registration, reconnect, pending-ID retention, invalid/missing identity/client metadata, scopes, account isolation, restart, refresh rotation/errors, cancellation/timeouts, sign-out races and renderer model shape.
- `scripts/verify-chatgpt-auth-ui.js` uses production Settings markup and event handlers in hidden, isolated Electron windows. Checks pending/cancel, returned IPC failures, email display, account choice/add, identity-only permission messaging, sign-out busy state and revocation notices in both themes at 700px/1200px.
- Live public discovery was checked on October 25, 2026: issuer `https://auth.openai.com`, JWKS `https://auth.openai.com/.well-known/jwks.json`, revocation `https://auth.openai.com/api/accounts/oauth/revoke`, supported ID-token algorithm `RS256`.
- Completed subscriber inference and packaged/native macOS checks still require manual verification. Mocked tests and the public discovery check do not establish account eligibility or live inference compatibility.
- Live follow-up: the user reached a real ChatGPT inference request after sign-in, but the service rejected the provider's forwarded `temperature` with HTTP 400. The provider also forwarded unsupported `max_output_tokens`; both were removed. Optional generation controls produce V3 warnings, including in collected non-streaming results. Completed live inference remains unverified. See the [official request restrictions](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations).
