# AI-Powered Code Dictionary

Hover over unfamiliar code elements to get an instant plain-English explanation with a code example. Perfect for beginner programmers learning HTML, CSS, JavaScript, and more.

## Features

- **🔍 Hover to learn** — Hover over any HTML tag, CSS property, JavaScript function, or Python keyword to see a quick definition and code example instantly.
- **📖 Deep dive** — Click the "Show detailed explanation" link in the hover tooltip to open a side panel with full syntax, use cases, common mistakes, and related concepts.
- **🔐 Your own API key** — Set your Groq API key securely via the Command Palette. Nothing is hardcoded or sent to anyone else.
- **⚙️ Customizable** — Choose which AI model to use and which languages trigger the hover (HTML, CSS, JavaScript, TypeScript, Python by default).
- **💾 Cached** — Explanations are cached for 5 minutes so re-hovering the same word is instant.

## Requirements

- A free [Groq API key](https://console.groq.com/keys) (sign up takes 30 seconds)
- Visual Studio Code 1.125.0 or higher

## Setup

1. **Install the extension** from the VS Code Marketplace or by running `code --install-extension ai-powered-code-dictionary.vsix`
2. **Set your API key** by opening the Command Palette (`Ctrl+Shift+P`) and running `AI Dictionary: Set Groq API Key`
3. **Hover over code** in any supported language to see explanations

## Extension Settings

This extension contributes the following settings:

| Setting | Description | Default |
|---|---|---|
| `ai-powered-code-dictionary.model` | The Groq AI model to use for explanations | `llama-3.1-8b-instant` |
| `ai-powered-code-dictionary.languages` | Languages that trigger the hover dictionary | `["html", "css", "javascript", "typescript", "python"]` |

### Available Models

| Model | Best for |
|---|---|
| `llama-3.1-8b-instant` | Fast, cheap quick explanations (default) |
| `llama-3.3-70b-versatile` | More detailed and accurate explanations |
| `mixtral-8x7b-32768` | Good balance of speed and quality |
| `gemma2-9b-it` | Lightweight and fast |

## Commands

| Command | Description |
|---|---|
| `AI Dictionary: Set Groq API Key` | Store your Groq API key securely |
| `AI Dictionary: Clear Groq API Key` | Remove your stored API key |
| `AI Dictionary: Show Detailed Explanation` | Open a side panel with a full deep dive on the hovered code element |

## Known Issues

- Deep dive explanations use `llama-3.3-70b-versatile` regardless of your selected model for best quality
- Only works on single words/identifiers (not entire lines or selections)

## Release Notes

### 0.0.1

Initial release:
- Hover over HTML, CSS, JavaScript, TypeScript, and Python for quick explanations
- Deep dive panel for detailed explanations
- Secure API key storage
- Configurable languages and models
- 5-minute caching for fast re-hovering