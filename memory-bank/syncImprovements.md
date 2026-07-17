# Memory Bank Memo: Sync Algorithm Limitations & Proposed Improvements

**Date**: July 17, 2026  
**Status**: Proposal / Reference  
**Subject**: Google Drive Snapshot Sync Improvements  

---

## 1. Algorithmic Correctness: Clock Skew Vulnerability

### Problem
PromptCatcher utilizes a Last-Write-Wins (LWW) merge policy in [shouldApplyRemoteRecord](file:///D:/Projects/PromptCatcher/prompt-catcher/electron/database.js#L1840) based on physical system UTC timestamps generated via `new Date().toISOString()`. If the local system clocks of two devices are out of sync:
* A modification with a future timestamp on Device A will overwrite a newer deletion tombstone on Device B.
* The deleted interaction/conversation will reappear in the history on both devices.

### Explanation
Physical clocks cannot be guaranteed to be perfectly synchronized across arbitrary user machines. A device with a clock set ahead of others will always dominate the LWW merge logic.

### Proposed Solution
* **Hybrid Logical Clocks (HLC)**: Replace physical system timestamps with a Hybrid Logical Clock combining physical timestamps with a logical event counter. This ensures a strict, monotonic ordering of database writes independent of local clock deviations.
* **Sticky Deletion Tombstones**: Modify the LWW rule so that a deletion tombstone (`deleted_at IS NOT NULL`) always wins against an active row unless the active row has an explicitly verified newer logical revision.

---

## 2. Sync Scheduling: Coalescing Lockout

### Problem
In [runSync](file:///D:/Projects/PromptCatcher/prompt-catcher/electron/sync-engine.js#L133), if a sync cycle is currently in progress, any subsequent trigger is ignored and coalesced into the active running promise:
```javascript
if (this.syncPromise) {
  return this.syncPromise;
}
```
If a user completes a chat turn or deletes a template *during* an upload phase, that modification is not automatically uploaded to Google Drive because the trigger was ignored while busy.

### Explanation
Coalescing prevents concurrent writes to Google Drive, which is correct. However, it fails to schedule a subsequent catch-up run for writes that occurred during the active execution.

### Proposed Solution
* **Queued Sync Requests / Dirty Flag**: Implement a queue or a simple `syncNeeded` boolean flag. If a mutation event occurs while `this.syncPromise` is active, set `syncNeeded = true`. Once the active sync completes, check the flag and run one final catch-up sync cycle if needed.

---

## 3. UI/UX Stability: Conversation Selection Resets

### Problem
When the sync engine completes a merge and updates the database, it sends a `sync-data-changed` IPC message. The renderer listens to this and reloads the default history via [loadDefaultHistory](file:///D:/Projects/PromptCatcher/prompt-catcher/src/renderer/modules/history.js#L394), which resets the user's active selection:
```javascript
selectedConversationId = conversations[0]?.id || null;
```
This causes the user's current chat workspace to suddenly close or switch to the newest conversation in the list, disrupting their workflow.

### Explanation
The UI reload logic does not preserve the user's active session state across database updates.

### Proposed Solution
* **Selection State Preservation**: Modify the history reload logic to store the active `selectedConversationId` before querying the database. After the reload, if the active conversation still exists in the newly fetched dataset, restore its selection state rather than resetting to the first item (`conversations[0]`).

---

## 4. Scalability: Full Snapshot Size Growth

### Problem
The sync engine uploads the *entire* template and interaction history database on every sync cycle in `snapshot.json`. As a user's chat history grows over months, the file size will expand significantly.

### Explanation
Uploading full snapshots consumes unnecessary network bandwidth, slows down the sync duration, and increases Google Drive API quota consumption.

### Proposed Solution
* **Delta (Incremental) Syncing**: Maintain a local transaction/mutation log in SQLite. Synchronize only the changes (deltas) made since the last successfully synced revision ID, instead of transferring the entire database snapshot.
