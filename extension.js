const vscode = require("vscode");
const Groq = require("groq-sdk");

// Cache config: responses live here for 5 minutes
const CACHE_TTL_MS = 5 * 60 * 1000;
const responseCache = new Map();
const deepDiveCache = new Map();

function activate(context) {
  console.log("AI-Powered Code Dictionary is now active!");

  // ---------------------------------------------------------------
  // Helper: get the API key from env (dev) or SecretStorage (prod)
  // ---------------------------------------------------------------
  async function getApiKey() {
    if (process.env.GROQ_API_KEY) {
      return process.env.GROQ_API_KEY;
    }
    return context.secrets.get("groqApiKey");
  }

  // ---------------------------------------------------------------
  // Helper: create a Groq client
  // ---------------------------------------------------------------
  function createGroqClient(apiKey) {
    return new Groq({ apiKey });
  }

  // ---------------------------------------------------------------
  // Helper: get a cached hover or null
  // ---------------------------------------------------------------
  function getCachedHover(word) {
    const cached = responseCache.get(word);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
      return cached.hover;
    }
    if (cached) responseCache.delete(word);
    return null;
  }

  function setCachedHover(word, hover) {
    responseCache.set(word, { hover, timestamp: Date.now() });
  }

  function getCachedDeepDive(word) {
    const cached = deepDiveCache.get(word);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
      return cached.content;
    }
    if (cached) deepDiveCache.delete(word);
    return null;
  }

  function setCachedDeepDive(word, content) {
    deepDiveCache.set(word, { content, timestamp: Date.now() });
  }

  // ---------------------------------------------------------------
  // Build prompts
  // ---------------------------------------------------------------
  function buildQuickPrompt(word) {
    return {
      messages: [
        {
          role: "system",
          content:
            "You are a beginner-friendly coding dictionary. Explain the code element, attribute, or keyword provided. Respond EXACTLY in this Markdown format (no extra text before or after):\n\n**What it is:** One sentence plain-English explanation.\n\n**Example:**\n```\n[2-3 line code example showing real usage]\n```",
        },
        { role: "user", content: `Explain: ${word}` },
      ],
      model: vscode.workspace
        .getConfiguration("ai-powered-code-dictionary")
        .get("model", "llama-3.1-8b-instant"),
      max_tokens: 150,
    };
  }

  function buildDeepDivePrompt(word) {
    return {
      messages: [
        {
          role: "system",
          content:
            "You are an expert coding educator. Provide a detailed, beginner-friendly explanation of the code element, attribute, or keyword provided. Use this exact Markdown structure:\n\n## What is it?\nTwo to three sentences explaining what it is in plain English.\n\n## Syntax\nShow the general syntax/pattern in a code block.\n\n## Example\nA practical code example in a code block.\n\n## Common Use Cases\n- Bullet point 1\n- Bullet point 2\n- Bullet point 3\n\n## Common Mistakes\n- Bullet point 1\n- Bullet point 2\n\n## Related Concepts\n- Comma-separated list of related elements or keywords\n\nBe thorough but still beginner-friendly. Use plain English.",
        },
        { role: "user", content: `Explain in detail: ${word}` },
      ],
      model: "llama-3.3-70b-versatile",
      max_tokens: 1000,
    };
  }

  // ---------------------------------------------------------------
  // Status bar item
  // ---------------------------------------------------------------
  const statusBarItem = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    100
  );
  statusBarItem.command = "ai-powered-code-dictionary.setApiKey";
  statusBarItem.tooltip = "Click to set your Groq API key";
  context.subscriptions.push(statusBarItem);

  async function updateStatusBar() {
    const key = await getApiKey();
    if (key) {
      statusBarItem.text = "$(check) AI Dict";
      statusBarItem.backgroundColor = undefined;
    } else {
      statusBarItem.text = "$(warning) AI Dict: Set Key";
      statusBarItem.backgroundColor = new vscode.ThemeColor(
        "statusBarItem.warningBackground"
      );
    }
    statusBarItem.show();
  }

  // ---------------------------------------------------------------
  // Command: set API key
  // ---------------------------------------------------------------
  const setKeyDisposable = vscode.commands.registerCommand(
    "ai-powered-code-dictionary.setApiKey",
    async () => {
      const input = await vscode.window.showInputBox({
        prompt: "Enter your Groq API key",
        password: true,
        placeHolder: "gsk_...",
        ignoreFocusOut: true,
        validateInput: (value) => {
          if (!value || value.trim().length === 0) {
            return "API key cannot be empty.";
          }
          if (!value.trim().startsWith("gsk_")) {
            return "Groq API keys typically start with 'gsk_'.";
          }
          return null;
        },
      });

      if (!input) return;

      await context.secrets.store("groqApiKey", input.trim());
      vscode.window.showInformationMessage(
        "✓ Groq API key saved securely. Hover over code to get explanations!"
      );
      updateStatusBar();
    }
  );
  context.subscriptions.push(setKeyDisposable);

  // ---------------------------------------------------------------
  // Command: clear API key
  // ---------------------------------------------------------------
  const clearKeyDisposable = vscode.commands.registerCommand(
    "ai-powered-code-dictionary.clearApiKey",
    async () => {
      await context.secrets.delete("groqApiKey");
      vscode.window.showInformationMessage(
        "Groq API key cleared. Use 'Set Groq API Key' to add a new one."
      );
      updateStatusBar();
    }
  );
  context.subscriptions.push(clearKeyDisposable);

  // ---------------------------------------------------------------
  // Command: deep dive — opens a detailed explanation in a panel
  // ---------------------------------------------------------------
  const deepDiveDisposable = vscode.commands.registerCommand(
    "ai-powered-code-dictionary.deepDive",
    async (word) => {
      if (!word || word.trim() === "") {
        vscode.window.showWarningMessage(
          "No code element selected for deep dive."
        );
        return;
      }

      const apiKey = await getApiKey();
      if (!apiKey) {
        const action = await vscode.window.showWarningMessage(
          "AI Dictionary needs a Groq API key to explain code.",
          "Set API Key"
        );
        if (action === "Set API Key") {
          vscode.commands.executeCommand(
            "ai-powered-code-dictionary.setApiKey"
          );
        }
        return;
      }

      // Check cache
      const cached = getCachedDeepDive(word);
      if (cached) {
        showDeepDivePanel(word, cached);
        return;
      }

      // Show loading indicator
      vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: `AI Dictionary: Loading deep dive for "${word}"...`,
          cancellable: false,
        },
        async () => {
          try {
            const groq = createGroqClient(apiKey);
            const chatCompletion = await groq.chat.completions.create(
              buildDeepDivePrompt(word)
            );

            const content =
              chatCompletion.choices[0]?.message?.content ||
              "No explanation found.";

            setCachedDeepDive(word, content);
            showDeepDivePanel(word, content);
          } catch (error) {
            console.error("Groq Deep Dive API Error:", error);

            let msg = "Could not fetch detailed explanation.";
            if (error.status === 401) {
              msg =
                "Invalid API key. Use the 'Set Groq API Key' command to update it.";
            } else if (error.status === 429) {
              msg = "Rate limited. Please wait a moment and try again.";
            } else if (error.code === "ENOTFOUND") {
              msg = "No internet connection. Check your network.";
            }

            vscode.window.showErrorMessage(`AI Dictionary: ${msg}`);
          }
        }
      );
    }
  );
  context.subscriptions.push(deepDiveDisposable);

  // ---------------------------------------------------------------
  // Helper: show a webview panel with deep dive content
  // ---------------------------------------------------------------
  function showDeepDivePanel(word, content) {
    const panel = vscode.window.createWebviewPanel(
      "aiDictionaryDeepDive",
      `AI Dictionary: ${word}`,
      vscode.ViewColumn.Beside,
      { enableScripts: false }
    );

    panel.webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      padding: 20px;
      max-width: 800px;
      margin: 0 auto;
      line-height: 1.6;
      color: var(--vscode-editor-foreground, #ccc);
      background: var(--vscode-editor-background, #1e1e1e);
    }
    h1 {
      border-bottom: 2px solid var(--vscode-textLink-foreground, #4da6ff);
      padding-bottom: 8px;
      font-size: 1.5em;
    }
    h2 {
      margin-top: 24px;
      color: var(--vscode-textLink-foreground, #4da6ff);
      font-size: 1.2em;
    }
    pre {
      background: var(--vscode-textBlockQuote-background, #2d2d2d);
      border-left: 3px solid var(--vscode-textLink-foreground, #4da6ff);
      padding: 12px;
      border-radius: 4px;
      overflow-x: auto;
    }
    code {
      font-family: 'Cascadia Code', 'Fira Code', Consolas, monospace;
      font-size: 0.9em;
    }
    ul {
      padding-left: 20px;
    }
    li {
      margin-bottom: 4px;
    }
    .header-link {
      font-size: 0.7em;
      color: var(--vscode-descriptionForeground, #888);
      margin-left: 10px;
    }
  </style>
  <title>AI Dictionary: ${escapeHtml(word)}</title>
</head>
<body>
  ${renderMarkdown(content)}
</body>
</html>`;

    panel.reveal(vscode.ViewColumn.Beside);
  }

  // ---------------------------------------------------------------
  // Simple Markdown → HTML renderer (safe, no scripts)
  // ---------------------------------------------------------------
  function escapeHtml(text) {
    // Use numeric entities to avoid auto-formatting issues
    var amp = String.fromCharCode(38) + "amp;";
    var lt = String.fromCharCode(38) + "lt;";
    var gt = String.fromCharCode(38) + "gt;";
    var quot = String.fromCharCode(38) + "#34;";
    return text
      .replace(/&/g, amp)
      .replace(/</g, lt)
      .replace(/>/g, gt)
      .replace(/"/g, quot);
  }

  function renderMarkdown(md) {
    // Split into lines and process block by block
    const lines = md.split("\n");
    let html = "";
    let inCodeBlock = false;
    let codeContent = "";
    let codeLang = "";
    let inList = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      // Code block handling
      if (line.trim().startsWith("```")) {
        if (inCodeBlock) {
          html += `<pre><code>${escapeHtml(codeContent.trimEnd())}</code></pre>\n`;
          codeContent = "";
          codeLang = "";
          inCodeBlock = false;
        } else {
          inCodeBlock = true;
          codeLang = line.trim().slice(3).trim();
        }
        continue;
      }

      if (inCodeBlock) {
        codeContent += line + "\n";
        continue;
      }

      // Close any open list
      if (inList && !line.startsWith("- ") && !line.startsWith("* ")) {
        html += "</ul>\n";
        inList = false;
      }

      // Headings
      if (line.startsWith("## ")) {
        html += `<h2>${escapeHtml(line.slice(3).trim())}</h2>\n`;
        continue;
      }
      if (line.startsWith("# ")) {
        html += `<h1>${escapeHtml(line.slice(2).trim())}</h1>\n`;
        continue;
      }

      // Bold with colon (e.g., "**What it is:**")
      const boldMatch = line.match(/^\*\*(.+?):\*\*(.*)$/);
      if (boldMatch) {
        html += `<p><strong>${escapeHtml(boldMatch[1])}:</strong>${escapeHtml(boldMatch[2])}</p>\n`;
        continue;
      }

      // List items
      if (line.startsWith("- ") || line.startsWith("* ")) {
        if (!inList) {
          html += "<ul>\n";
          inList = true;
        }
        html += `<li>${escapeHtml(line.slice(2).trim())}</li>\n`;
        continue;
      }

      // Regular paragraph
      if (line.trim() === "") {
        continue;
      }

      html += `<p>${escapeHtml(line.trim())}</p>\n`;
    }

    // Close any open blocks
    if (inCodeBlock) {
      html += `<pre><code>${escapeHtml(codeContent.trimEnd())}</code></pre>\n`;
    }
    if (inList) {
      html += "</ul>\n";
    }

    return html;
  }

  // ---------------------------------------------------------------
  // First-run notification
  // ---------------------------------------------------------------
  (async function showStartupPrompt() {
    const key = await getApiKey();
    if (!key) {
      const action = await vscode.window.showInformationMessage(
        "AI Dictionary needs a Groq API key to explain code on hover.",
        "Set API Key",
        "Learn More"
      );
      if (action === "Set API Key") {
        vscode.commands.executeCommand(
          "ai-powered-code-dictionary.setApiKey"
        );
      } else if (action === "Learn More") {
        vscode.env.openExternal(
          vscode.Uri.parse("https://console.groq.com/keys")
        );
      }
    }
  })();

  // ---------------------------------------------------------------
  // Hover provider
  // ---------------------------------------------------------------
  let hoverDisposable = null;

  function registerHoverProvider() {
    if (hoverDisposable) {
      hoverDisposable.dispose();
    }

    const languages = vscode.workspace
      .getConfiguration("ai-powered-code-dictionary")
      .get("languages", ["html", "css", "javascript", "typescript", "python"]);

    hoverDisposable = vscode.languages.registerHoverProvider(languages, {
      async provideHover(document, position, token) {
        const range = document.getWordRangeAtPosition(position);
        const word = document.getText(range);

        if (!word || word.trim() === "") {
          return;
        }

        // Check cache first
        const cached = getCachedHover(word);
        if (cached) {
          return cached;
        }

        // Get API key
        const apiKey = await getApiKey();
        if (!apiKey) {
          return new vscode.Hover(
            new vscode.MarkdownString(
              "**AI Dictionary:** No API key configured. " +
                "[Set your key](command:ai-powered-code-dictionary.setApiKey) to get explanations."
            )
          );
        }

        try {
          const groq = createGroqClient(apiKey);
          const chatCompletion = await groq.chat.completions.create(
            buildQuickPrompt(word)
          );

          const explanation =
            chatCompletion.choices[0]?.message?.content ||
            "No explanation found.";

          // Append a clickable "deep dive" link at the bottom
          const markdownText = new vscode.MarkdownString(
            explanation +
              `\n\n---\n[🔍 Show detailed explanation](command:ai-powered-code-dictionary.deepDive?${encodeURIComponent(JSON.stringify([word]))})`
          );
          markdownText.isTrusted = true;

          const hover = new vscode.Hover(markdownText);

          setCachedHover(word, hover);
          return hover;
        } catch (error) {
          console.error("Groq API Error:", error);

          let errorMessage =
            "*(AI Dictionary could not fetch a definition right now.)*";

          if (error.status === 401) {
            errorMessage =
              "**AI Dictionary:** Invalid API key. " +
              "[Update your key](command:ai-powered-code-dictionary.setApiKey).";
          } else if (error.status === 429) {
            errorMessage =
              "**AI Dictionary:** Rate limited. Please wait a moment and try again.";
          } else if (error.code === "ENOTFOUND") {
            errorMessage =
              "**AI Dictionary:** No internet connection. Check your network and try again.";
          }

          return new vscode.Hover(new vscode.MarkdownString(errorMessage));
        }
      },
    });

    context.subscriptions.push(hoverDisposable);
  }

  registerHoverProvider();

  // Re-register when configuration changes
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (
        event.affectsConfiguration("ai-powered-code-dictionary.languages") ||
        event.affectsConfiguration("ai-powered-code-dictionary.model")
      ) {
        registerHoverProvider();
      }
    })
  );

  // Initialize status bar
  updateStatusBar();
}

function deactivate() {}

module.exports = {
  activate,
  deactivate,
};