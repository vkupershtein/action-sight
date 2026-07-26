# Sync Feature: Google Drive Sync (Version 2)

## Scope

- **Templates:** Synced using the snapshot-based model via `snapshot.json`. The template count is small, so full-snapshot replacement remains highly efficient.
- **Interactions (History):** Synced using a transaction/event-log replay model. Individual events are recorded and segmented into multiple files once they exceed size thresholds.
- **Device-Local Settings:** Remain local-only (OpenRouter keys, theme, hotkeys, default pin).

---

## Core Model

### Templates
- Carry `sync_id`, `deleted_at`, and `last_modified_by`.
- Deletes are soft deletes (tombstones).
- Merge is snapshot-based and resolves names/conflicts.

### Interactions
- Sync-enabled deletes are soft deletes (`deleted_at` is set to the deletion timestamp).
- Events are represented as full-row upserts in the transaction log segments.
- Sync replication runs within a context-aware bypass flag (`withoutMutationEvents`), which suppresses local mutation event emission during replay to prevent sync feedback loops.
- Local SQLite FTS5 triggers continue to run during replay, ensuring the local search index stays in sync.

---

## Sync Flow & Rollover Logic

1. **Manifest and ETag Concurrency:**
   - The engine reads `manifest.json` from the Google Drive `appDataFolder`.
   - Uses optimistic concurrency checks via Google Drive revisions/ETags to manage concurrent uploads.

2. **Incoming Replays (Downloads):**
   - The client compares its local `sync_last_sync_at` timestamp ($T$) with the `lastUpdatedAt` field of segments in `manifest.json`.
   - Only segments where `lastUpdatedAt > T` are downloaded and applied.
   - Events in the segments are replayed chronologically.
   - **Timestamp Preservation:** Original timestamps (`created_at` and `updated_at`) of remote events are written directly into the local SQLite database.

3. **Outgoing Changes (Uploads):**
   - The client queries local interaction mutations where `updated_at > T` and the `last_modified_by` matches the local client ID (or is null), preventing replayed remote events from being re-exported and uploaded.
   - The client downloads the active segment (where `isFull: false` in the manifest). A read error on the active segment is treated as a fatal failure, aborting the sync run immediately to prevent overwriting existing remote segment files.
   - Events are appended to the active segment.
   - If the active segment's size exceeds **1 MB** after appending, it is marked as full (`isFull = true`), uploaded to Drive, and a new sequentially numbered segment is created.
   - The client uploads updated segment files and the new `manifest.json`, resolving the `interactionCount` by querying the active interaction count directly from the local database.

---

## Legacy Format Migration

To protect the local database from chronologically-corrupted records created by the old snapshot format:
1. **Detection:** If `manifest.json` has `version: 1` or is missing version metadata, it is recognized as legacy.
2. **Discarding Remote History:** The old interaction list in the legacy `snapshot.json` is discarded and ignored (not merged locally).
3. **Migration:** Local templates are merged. The client converts local interactions into initial events, uploads them starting at `interactions_segment_001.json`, and writes a new version 2 `manifest.json`. The provider then cleans up space by uploading a template-only `snapshot.json`.

---

## Large Local catch-up (Initial Sync / Long Offline)

If a client has a massive backlog of local unsynced interactions:
1. **Batched Event Segmenting:** Unsynced events are divided into chunks (max 500 events or ~500 KB per chunk).
2. **Rollover Loop:** The client fills the active segment to its limit, allocates remaining chunks to new numbered segments (e.g. `interactions_segment_002.json`), and uploads all segments in a single batch.
