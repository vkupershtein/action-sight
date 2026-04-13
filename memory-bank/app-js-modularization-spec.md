# App.js Modularization Issue Spec

## Objective

Refactor `src/renderer/app.js` into cohesive, instance-based modules/classes while preserving behavior.

## Mandatory Constraints

1. No mutable module-level runtime state for chat/review/session flow.
2. Runtime state must be instance state (`this.*`) owned by objects.
3. No static-method-oriented architecture for application flow.
4. No oversized constructor that performs full setup and wiring logic inline.
5. Keep SRP boundaries clear across state, orchestration, rendering, IPC integration, and domain logic.

## Completion Definition

Task is complete only when all issues below are closed and verified:

1. `app.js` is reduced to a thin composition root and startup wiring layer.
2. Stateful workflow logic is encapsulated in instance classes.
3. Duplicate send/stream/history/attachment logic is unified behind reusable methods.
4. Main mode and review mode continue to behave identically to current UX.
5. Event wiring and teardown responsibilities are centralized and testable.
6. Regression checklist passes for all supported chat/review/history flows.

## Current Problem Summary

`src/renderer/app.js` currently mixes too many concerns in one file:

1. Large mutable global state surface.
2. View rendering mixed with workflow/domain logic.
3. Duplicate request send preparation across main/review paths.
4. Duplicate streaming update/complete handling.
5. Duplicate conversation hydration logic across open/restore/resume paths.
6. Duplicate reset/state-transition logic across tool-open/review-enter/review-exit paths.
7. Listener registration spread across multiple setup functions without a single lifecycle owner.

## Issues To Close

## ISSUE-01: Introduce Application Composition Root

### Problem

`app.js` acts as both composition root and implementation host for all runtime features.

### Required Change

Create a small composition root class/module that:

1. Instantiates all runtime services/controllers.
2. Calls `init()` on startup.
3. Contains no business logic beyond wiring and bootstrap ordering.

### Acceptance Criteria

1. `app.js` no longer owns workflow logic directly.
2. Bootstrap order remains deterministic and equivalent to current behavior.
3. Startup errors are surfaced consistently through notifications/logging.

## ISSUE-02: Move Runtime State Into Instance State Container

### Problem

Renderer runtime state is currently spread across mutable module variables.

### Required Change

Introduce one state owner class (for example `MainWindowState`) with explicit instance fields for:

1. Templates, history conversations, active history query.
2. Selected tool/history IDs and sidebar tab state.
3. Detail conversation state (`conversationId`, `turnIndex`, `messages`).
4. Pending stream buffers (`pendingRequestMessages`, `pendingAssistantText`).
5. Attachments and first-turn seeds.
6. UI mode/review session flags.
7. Context panel and drag state.

### Acceptance Criteria

1. Mutable runtime state is no longer represented by module-level `let` variables.
2. State writes happen through instance methods or controlled property access on state owner.
3. Read/write paths remain traceable and predictable.

## ISSUE-03: Extract Request Session Service (Send Pipeline Unification)

### Problem

Main send, review initial send, review follow-up send, and parameter-rerun flows duplicate critical steps:

1. Model/settings resolution.
2. Attachment part preparation.
3. Pending stream state setup.
4. IPC request payload construction.
5. Send error rollback behavior.

### Required Change

Create a request session service that exposes explicit operations such as:

1. `sendMainMessage(...)`
2. `sendReviewInitialMessage(...)`
3. `sendReviewFollowupMessage(...)`
4. `rerunInitialWithParams(...)`

Internally, shared steps must be centralized.

### Acceptance Criteria

1. Common send pipeline code is implemented once and reused.
2. All send entry points preserve existing payload semantics.
3. Error handling is standardized and mode-safe.

## ISSUE-04: Unify Streaming Event Handling

### Problem

Main and review stream handlers duplicate update/complete state transitions.

### Required Change

Create stream handling methods that accept stream target (`main` or `review`) and shared payload contract.

### Acceptance Criteria

1. Update handling is unified and target-specific differences are explicit.
2. Complete handling is unified and target-specific post-actions are explicit.
3. Transcript finalization remains correct (no message loss, no duplicate user turns).

## ISSUE-05: Extract Conversation Service

### Problem

Conversation normalization/build/upsert/hydration logic is distributed and partially duplicated.

### Required Change

Create a conversation service responsible for:

1. Conversation grouping/sorting utilities.
2. Local upsert for interaction events.
3. History open/hydrate/restore helpers.
4. First-turn input seed recovery.

### Acceptance Criteria

1. History-open, restore-before-send, and review-resume share a single hydration backend.
2. Conversation ordering and turn ordering remain deterministic.
3. Active-search behavior (refresh vs local upsert) remains preserved.

## ISSUE-06: Extract Attachment Service

### Problem

Attachment logic is spread across read/normalize/clone/resolve/build paths with mixed responsibilities.

### Required Change

Create attachment service with clear responsibilities:

1. Normalize incoming attachment entries.
2. Build request parts from file refs and inline data.
3. Clone attachment snapshots for reruns.
4. Validate attachment mode constraints.

### Acceptance Criteria

1. Attachment conversion and validation logic lives in one place.
2. Initial-seed attachment replay for reruns is preserved.
3. UI chip rendering consumes normalized shape only.

## ISSUE-07: Extract UI Mode/Session State Controller

### Problem

UI mode transitions and review session flags are mutated in multiple functions.

### Required Change

Create controller for:

1. Main/review compact/review expanded transitions.
2. Enter/exit review session lifecycle.
3. Sidebar/context collapse session behavior.
4. Replace bar/send button mode states.

### Acceptance Criteria

1. Mode transitions are managed by dedicated methods with explicit pre/post effects.
2. Review entry/exit side effects are no longer scattered.
3. Session storage keys are read/written through one abstraction.

## ISSUE-08: Extract Rendering/Presenter Layer

### Problem

Render functions currently read and mutate application state directly.

### Required Change

Create renderer/presenter module(s) that:

1. Render based on immutable view models/snapshots.
2. Avoid direct domain state mutation.
3. Keep DOM composition responsibilities separate from orchestration.

### Acceptance Criteria

1. Render methods are idempotent and state-input-driven.
2. No hidden side effects in rendering code.
3. Message row rendering/edit-toolbar logic is isolated and reusable.

## ISSUE-09: Centralize Event Binding Lifecycle

### Problem

DOM and IPC subscriptions are distributed and not lifecycle-owned by one object.

### Required Change

Create event binder/listener registry that:

1. Registers all DOM listeners in one place.
2. Registers all IPC handlers in one place.
3. Supports optional teardown/unsubscribe path.

### Acceptance Criteria

1. One class/module is responsible for listener lifecycle.
2. Event handlers delegate to services/controllers without inline business logic.
3. No duplicate event registration across repeated initialization paths.

## ISSUE-10: Normalize Error and Notification Policy

### Problem

Send/stream/history operations currently emit errors in inconsistent ways.

### Required Change

Define and apply error policy:

1. User-facing notification for actionable failures.
2. Silent handling only for explicitly non-critical fallback paths.
3. Structured error mapping for attachment/model/request failures.

### Acceptance Criteria

1. Equivalent failures produce equivalent user messages across modes.
2. Internal fallback paths do not hide critical failures.
3. Error states do not leave stale streaming/session flags.

## ISSUE-11: Regression Verification Matrix

### Problem

Large refactor risk is high without explicit behavior checklist.

### Required Change

Define and execute verification for:

1. New tool chat flow (first send + follow-up).
2. Review deferred initial send.
3. Review non-deferred initial streaming.
4. Resume conversation from history.
5. Parameter rerun with first-turn seed.
6. Attachment send paths (file-ref and inline).
7. Stream stop behavior.
8. Review compact/expanded switching.
9. History event-driven updates with and without active search query.
10. Replace action behavior when enabled/disabled.

### Acceptance Criteria

1. No transcript loss across multi-turn flows.
2. No attachment drift between reruns and follow-ups.
3. No mode desynchronization between UI and streaming state.

## ISSUE-12: Incremental Delivery Plan

### Problem

Refactoring all at once increases regression and merge risk.

### Required Change

Deliver in stages with behavior parity gates:

1. Stage A: State owner + composition root.
2. Stage B: Request session + stream handlers.
3. Stage C: Conversation + attachment services.
4. Stage D: UI mode controller + renderer extraction.
5. Stage E: Event binder consolidation + cleanup.

### Acceptance Criteria

1. Each stage is mergeable and runnable.
2. Behavior parity is validated at each stage.
3. Dead code removal happens only after replacement is verified.

## Suggested Target Module Layout

1. `src/renderer/modules/main-window/main-window-controller.js`
2. `src/renderer/modules/main-window/main-window-state.js`
3. `src/renderer/modules/main-window/request-session-service.js`
4. `src/renderer/modules/main-window/stream-session-service.js`
5. `src/renderer/modules/main-window/history-conversation-service.js`
6. `src/renderer/modules/main-window/attachment-service.js`
7. `src/renderer/modules/main-window/ui-mode-controller.js`
8. `src/renderer/modules/main-window/main-window-renderer.js`
9. `src/renderer/modules/main-window/main-window-event-binder.js`

## Out Of Scope

1. Functional redesign of UX.
2. IPC contract changes unrelated to modularization.
3. New features beyond parity and maintainability improvements.

