# Project Brief: PromptCatcher

## Overview
PromptCatcher is a Windows desktop application built with Electron. It lets users apply reusable prompt templates to selected text from any application and stream responses from OpenRouter. The result is reviewed in a modal and can replace the original text or be continued in the main window.

## Core Concept
PromptCatcher acts as a fast bridge between a user's current workflow and LLMs:

- Select text in any app.
- Press a global hotkey.
- Choose a template (or run a pinned default).
- Review the response and replace text or continue.

## Key Features

1. Global hotkey capture from any application.
2. Template system with `{{input}}` and parameter placeholders.
3. OpenRouter API streaming (model selection and provider shortcuts).
4. Response review modal with follow-ups and editable output.
5. Unified pre-send input mode (typed text + selected text + optional image/PDF attachments) and web search per template.
6. Interaction history with prompt, response, status, and errors.
7. System tray integration and background operation.
8. Local storage in SQLite.

## Recent Milestones

- January 2026: Default template pinning (skip selector).
- February 2026: Migration from WebView automation to direct OpenRouter API streaming.
- February 2026: Added model selection, OpenRouter key storage (encrypted), and history UI.
- February 2026: Added optional attachments and web search toggles in templates.
- March 2026: Replaced separate image/PDF template toggles with unified pre-send input mode.

## Target Platform

- Windows 10/11, macOS 10.15+ (Catalina and later).

## Primary Use Cases

1. Text improvement and editing.
2. Translation and localization.
3. Custom prompt-based transformations.
4. Rapid AI-assisted content creation.

## Technical Approach

- Electron for desktop runtime.
- Main-process OpenRouter client with SSE streaming and abort support.
- Custom automation: `win-automation` C++ addon on Windows, AppleScript keystroke/focus simulation on macOS.
- SQLite for templates, settings, and interaction history.
- Modal workflow windows for template selection and response review.

## Project Goals

- Keep users in their current application with minimal context switching.
- Make repeated prompt workflows fast and consistent.
- Provide reliable, streaming results with editable review.
- Support advanced inputs (files and web search) without bloating the UI.

## History Summary

- 2025: WebView automation for ChatGPT and Gemini.
- Feb 2026: Switched to OpenRouter API for reliability, streaming, and attachment support.
