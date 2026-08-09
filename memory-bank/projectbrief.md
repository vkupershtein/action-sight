# Project Brief: PromptCatcher

## Overview
PromptCatcher is a Windows and macOS desktop application built with Electron. It lets users apply reusable prompt templates to selected text from any application and stream responses from LLM providers via OpenRouter. The result can replace the original text or be continued in the main window.

## Core Concept
PromptCatcher acts as a fast bridge between a user's current workflow and LLMs:
- Select text in any application.
- Press a global hotkey.
- Apply a prompt template (or run a pinned default template).
- Review/edit the streaming response and replace the original text or continue the conversation.

## Key Features
1. **Cross-Platform Automation**: C++ `win-automation` addon on Windows; AppleScript-based keystroke/focus simulation on macOS.
2. **Template System**: Supports `{{input}}` and parameter placeholders (e.g., tone selection, reasoning effort).
3. **Advanced Inputs**: Unified pre-send input mode (typed text + selected text + optional image/PDF/screenshot attachments), adaptive web search, and AI-callable web-page fetch per template with embedded interactive sign-in/consent handling for allowed public hosts.
4. **OpenRouter Direct Streaming**: Native Vercel AI SDK integration for fast, reliable LLM responses with provider fallbacks.
5. **Unified Review Workspace**: Embedded review surfaces within the main window for quick response edits, follow-ups, and text replacement.
6. **Threaded History**: SQLite-backed interaction history organized by conversations, supporting search (FTS5) and resume.
7. **Cloud Sync**: Row-level Google Drive sync (appDataFolder) for templates and history using custom conflict resolution and tombstones.
8. **System Tray Integration**: Background operation with global and per-template hotkey registration.

## Target Platforms
- Windows 10/11
- macOS 10.15+ (Catalina and later)

## Technical Approach
- Electron desktop runtime with Node.js main process and context-isolated renderer.
- SQLite (`better-sqlite3`) for local storage, FTS5 for history search.
- Vercel AI SDK for LLM integration with direct OpenRouter streaming.
- Google OAuth 2.0 PKCE + Drive API for decentralized sync.
