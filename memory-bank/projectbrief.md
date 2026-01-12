# Project Brief: PromptCatcher

## Overview
PromptCatcher is a Windows desktop application built with Electron that allows users to apply pre-created prompt templates to selected text from any application and get responses from web chatbots (ChatGPT, Gemini) through an embedded WebView.

## Core Concept
The application acts as a bridge between the user's workflow and AI chatbots. Users can select text anywhere on their system, press a global hotkey, choose a template, and have the AI-processed result automatically replace their original text.

## Key Features
1. **Global Hotkey Integration**: Customizable hotkey (default: Ctrl+Shift+Space) to capture selected text from any application
2. **Template System**: Create, edit, and manage prompt templates with {{input}} placeholders
3. **Multi-Chatbot Support**: Works with ChatGPT and Gemini web interfaces
4. **Modal-Based Workflow**: Non-intrusive workflow with template selector and response review modals (streaming replaces the need for a loading spinner)
5. **Response Review & Editing**: Preview and edit chatbot responses before applying, with choice to replace text or continue in chatbot
6. **Background Processing**: Main window works hidden while user stays in their application
7. **Local Storage**: SQLite database for template management
8. **Clean UI**: Dark-themed, minimalistic interface with template sidebar and system tray integration

## Recent Workflow Update (January 2026)
- Users can **pin exactly one template as the default**.
- When a default template is pinned, **hotkey usage skips the template selector** and runs the pinned template immediately.

## Target Platform
- Windows 10/11
- Desktop application (Electron-based)

## Primary Use Cases
1. Text improvement and editing workflows
2. Translation tasks
3. Custom prompt-based text transformations
4. Rapid AI-assisted content creation

## Technical Approach
- Electron for cross-platform desktop framework
- Embedded WebView for chatbot interaction (no API keys required)
- Custom native Windows automation module (`win-automation`) for clipboard automation and text insertion
- SQLite for local data persistence
- JavaScript injection for chatbot interface automation

## Project Goals
- Seamless integration with user's existing workflow
- Fast, friction-free AI interaction
- Template reusability for common tasks
- Support multiple AI chatbots without API costs
