# Project Brief: ActionSight

## Overview
ActionSight is a Windows and macOS desktop application built with Electron. It lets users apply reusable prompt templates (actions) or start open-ended AI chats, process selected text from any application, capture voice/screenshot inputs, and stream responses from LLM providers via OpenRouter. The result can replace the original text or be continued in the main review workspace.

## Core Concept
ActionSight acts as a fast bridge between a user's current workflow and LLMs:
- Select text in any application or speak a prompt using integrated voice transcription.
- Press a global hotkey.
- Apply a prompt action (or run a pinned default action / built-in Chat action).
- Review and edit the streaming response, leverage live web search or webpage/transcript extractions, and replace original text or continue the conversation.

## Key Features
1. **Cross-Platform Desktop Integration**: C++ `win-automation` addon and platform-scoped custom titlebar on Windows; AppleScript-based keystroke/focus simulation and native window framing on macOS.
2. **Action & Template System**: Reusable prompt actions with `{{input}}` and parameter placeholders (e.g., tone selection, reasoning effort), default action pinning, and protected built-in "Chat" action.
3. **Advanced Composer & Input Modes**: Unified pre-send input mode (typed text + selected text + optional image/PDF/screenshot attachments), OpenRouter Whisper voice input with active visualizer, and screenshot snipping overlay.
4. **Unified Web Access & Extraction**: Consolidated "Web Access" tool powering adaptive web search, AI-callable web-page extraction (with embedded interactive sign-in/consent handling for gated public hosts), YouTube transcript extraction tool, and automated PDF/image URL vision extraction.
5. **OpenRouter Direct Streaming & Dynamic Model Selection**: Native Vercel AI SDK integration with direct OpenRouter streaming, automatic failover routing, and dynamic model mapping (`reasoning_models`, `default_models`, and `task_models` for title generation and voice transcription).
6. **Unified Review Workspace & Automatic Title Generation**: Embedded review surfaces for response edits, multi-turn follow-ups, text replacement, and background title generation on turn 1.
7. **Interactive Onboarding & UI Tour**: 4-step Setup Wizard and 8-step interactive JSON-driven Guided UI Tour with spotlight mask cutouts and settings revisit options.
8. **Threaded History & Storage**: SQLite-backed interaction history with FTS5 search indexing, lazy conversion of orphaned action threads to Chat, and infinite scroll pagination.
9. **Cloud Sync**: Row-level Google Drive sync (appDataFolder) for templates and event-log interaction history using custom conflict resolution and tombstones.
10. **Project Support & System Tray**: Free GPLv3 app with optional Buy Me a Coffee project support from Settings, onboarding, the assistant message toolbar, and the status bar, plus system tray operation with global/action hotkeys. No trial, activation, device fingerprinting or paid-access checks.

## Target Platforms
- Windows 10/11
- macOS 10.15+ (Catalina and later)

## Technical Approach
- Electron desktop runtime with Node.js main process and context-isolated renderer.
- SQLite (`better-sqlite3`) for local storage, FTS5 for history search.
- Vercel AI SDK v6 + `@openrouter/ai-sdk-provider` for LLM integration with direct OpenRouter streaming.
- Google OAuth 2.0 PKCE + Drive API for decentralized event-log sync.
- Optional `BUYMEACOFFEE_URL` embedded at build time for Buy Me a Coffee project support; missing/invalid values do not block startup and show a toast notification when clicked. See [licensingSpec.md](licensingSpec.md).
- OS credential manager (`safeStorage`) for encrypting API keys and sync credentials.
