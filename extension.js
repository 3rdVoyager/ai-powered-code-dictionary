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
  // Helper: get a full word including surrounding HTML < >
  // ---------------------------------------------------------------
  function getWordAtPosition(document, position) {
    // Try to detect if we're inside angle brackets (HTML tags/attributes)
    const textBefore = document.getText(
      new vscode.Range(
        new vscode.Position(position.line, Math.max(0, position.character - 10)),
        position
      )
    );
    const textAfter = document.getText(
      new vscode.Range(
        position,
        new vscode.Position(position.line, Math.min(document.lineAt(position.line).text.length, position.character + 10))
      )
    );

    // Check if we're inside angle brackets
    const angleBracketBefore = textBefore.lastIndexOf("<");
    const angleBracketAfter = textAfter.indexOf(">");
    const closingBracketBefore = textBefore.lastIndexOf(">");
    const closingBracketAfter = textAfter.indexOf("<");

    // If we're between < and >, capture the full tag including brackets
    const isInsideTag =
      angleBracketBefore !== -1 &&
      angleBracketAfter !== -1 &&
      (closingBracketBefore === -1 || angleBracketBefore > closingBracketBefore) &&
      (closingBracketAfter === -1 || angleBracketAfter < closingBracketAfter);

    if (isInsideTag) {
      // Expand to include the angle brackets
      const startPos = new vscode.Position(
        position.line,
        Math.max(0, position.character - textBefore.length + angleBracketBefore)
      );
      const endPos = new vscode.Position(
        position.line,
        position.character + angleBracketAfter + 1
      );
      const range = new vscode.Range(startPos, endPos);
      return {
        word: document.getText(range),
        range: range,
      };
    }

    // Fall back to default word range
    const range = document.getWordRangeAtPosition(position);
    if (!range) return null;
    return {
      word: document.getText(range),
      range: range,
    };
  }

  // ---------------------------------------------------------------
  // Cache helpers
  // ---------------------------------------------------------------
  function getCachedHover(cacheKey) {
    const cached = responseCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
      return cached.hover;
    }
    if (cached) responseCache.delete(cacheKey);
    return null;
  }

  function setCachedHover(cacheKey, hover) {
    responseCache.set(cacheKey, { hover, timestamp: Date.now() });
  }

  function getCachedDeepDive(cacheKey) {
    const cached = deepDiveCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
      return cached.content;
    }
    if (cached) deepDiveCache.delete(cacheKey);
    return null;
  }

  function setCachedDeepDive(cacheKey, content) {
    deepDiveCache.set(cacheKey, { content, timestamp: Date.now() });
  }

  // ---------------------------------------------------------------
  // Build prompts (now with language context)
  // ---------------------------------------------------------------
  function buildQuickPrompt(word, languageId) {
    return {
      messages: [
        {
          role: "system",
          content: `You are a beginner-friendly coding dictionary for ${languageId}. Explain the code element, attribute, or keyword provided. Respond EXACTLY in this Markdown format (no extra text before or after):

**What it is:** One sentence plain-English explanation.

**Example:**
\`\`\`${languageId}
[2-3 line code example showing real usage in ${languageId}]
\`\`\``,
        },
        {
          role: "user",
          content: `In ${languageId}, explain: ${word}`,
        },
      ],
      model: vscode.workspace
        .getConfiguration("ai-powered-code-dictionary")
        .get("model", "llama-3.1-8b-instant"),
      max_tokens: 150,
    };
  }

  function buildDeepDivePrompt(word, languageId) {
    return {
      messages: [
        {
          role: "system",
          content: `You are an expert coding educator for ${languageId}. Provide a detailed, beginner-friendly explanation of the code element, attribute, or keyword provided. Use this exact Markdown structure:

## What is it?
Two to three sentences explaining what it is in plain English.

## Syntax
Show the general syntax/pattern in a ${languageId} code block.

## Example
A practical ${languageId} code example in a code block.

## Common Use Cases
- Bullet point 1
- Bullet point 2
- Bullet point 3

## Common Mistakes
- Bullet point 1
- Bullet point 2

## Related Concepts
- Comma-separated list of related elements or keywords

Be thorough but still beginner-friendly. Use plain English.`,
        },
        {
          role: "user",
          content: `In ${languageId}, explain in detail: ${word}`,
        },
      ],
      model: "llama-3.3-70b-versatile",
      max_tokens: 1000,
    };
  }

  function buildExplainSnippetPrompt(code, languageId) {
    return {
      messages: [
        {
          role: "system",
          content: `You are a beginner-friendly coding tutor. The user has highlighted a snippet of ${languageId} code and wants it explained. Break it down simply.

Use this Markdown format (no extra text before or after):

## What this code does
One paragraph plain-English explanation of what this code accomplishes.

## Line-by-line breakdown
\`\`\`${languageId}
[The snippet with inline comments on each line explaining what it does]
\`\`\`

## Key concepts used
- Bullet list of important concepts, keywords, or functions in the snippet

Keep explanations beginner-friendly. Assume the user is new to coding.`,
        },
        {
          role: "user",
          content: `Explain this ${languageId} code snippet:\n\n\`\`\`${languageId}\n${code}\n\`\`\``,
        },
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
  // Command: explain selected code snippet
  // ---------------------------------------------------------------
  const explainSnippetDisposable = vscode.commands.registerCommand(
    "ai-powered-code-dictionary.explainSnippet",
    async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        vscode.window.showWarningMessage("No active editor to explain.");
        return;
      }

      const selection = editor.selection;
      const code = editor.document.getText(selection);
      if (!code || code.trim() === "") {
        vscode.window.showWarningMessage(
          "Select some code first, then run 'Explain Code Snippet'."
        );
        return;
      }

      const languageId = editor.document.languageId;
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

      // Show loading indicator
      vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: "AI Dictionary: Explaining code snippet...",
          cancellable: false,
        },
        async () => {
          try {
            const groq = createGroqClient(apiKey);
            const chatCompletion = await groq.chat.completions.create(
              buildExplainSnippetPrompt(code, languageId)
            );

            const content =
              chatCompletion.choices[0]?.message?.content ||
              "No explanation found.";

            showSnippetPanel(content, languageId);
          } catch (error) {
            console.error("Groq Explain Snippet Error:", error);

            let msg = "Could not explain code snippet.";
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
  context.subscriptions.push(explainSnippetDisposable);

  // ---------------------------------------------------------------
  // Command: deep dive — opens a detailed explanation in a panel
  // ---------------------------------------------------------------
  const deepDiveDisposable = vscode.commands.registerCommand(
    "ai-powered-code-dictionary.deepDive",
    async (word, languageId) => {
      // If invoked from command palette with no args, get from active editor
      if (!word) {
        const editor = vscode.window.activeTextEditor;
        if (editor) {
          const position = editor.selection.active;
          const result = getWordAtPosition(editor.document, position);
          if (result) {
            word = result.word;
            languageId = editor.document.languageId;
          }
        }
      }

      if (!word || word.trim() === "") {
        vscode.window.showWarningMessage(
          "No code element selected for deep dive."
        );
        return;
      }

      // If languageId wasn't passed, try to get it from the active editor
      if (!languageId) {
        const editor = vscode.window.activeTextEditor;
        if (editor) {
          languageId = editor.document.languageId;
        }
      }
      languageId = languageId || "code";

      const cacheKey = `deepdive:${languageId}:${word}`;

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
      const cached = getCachedDeepDive(cacheKey);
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
              buildDeepDivePrompt(word, languageId)
            );

            const content =
              chatCompletion.choices[0]?.message?.content ||
              "No explanation found.";

            setCachedDeepDive(cacheKey, content);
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
  // Helpers: show webview panels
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
  </style>
  <title>AI Dictionary: ${escapeHtml(word)}</title>
</head>
<body>
  ${renderMarkdown(content)}
</body>
</html>`;

    panel.reveal(vscode.ViewColumn.Beside);
  }

  function showSnippetPanel(content, languageId) {
    const panel = vscode.window.createWebviewPanel(
      "aiDictionarySnippet",
      "AI Dictionary: Code Explanation",
      vscode.ViewColumn.Beside,
      { enableScripts: false }
    );

    const title = languageId
      ? `Code Explanation (${languageId})`
      : "Code Explanation";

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
  </style>
  <title>${escapeHtml(title)}</title>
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
    const lines = md.split("\n");
    let html = "";
    let inCodeBlock = false;
    let codeContent = "";
    let inList = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      if (line.trim().startsWith("```")) {
        if (inCodeBlock) {
          html += `<pre><code>${escapeHtml(codeContent.trimEnd())}</code></pre>\n`;
          codeContent = "";
          inCodeBlock = false;
        } else {
          inCodeBlock = true;
        }
        continue;
      }

      if (inCodeBlock) {
        codeContent += line + "\n";
        continue;
      }

      if (inList && !line.startsWith("- ") && !line.startsWith("* ")) {
        html += "</ul>\n";
        inList = false;
      }

      if (line.startsWith("## ")) {
        html += `<h2>${escapeHtml(line.slice(3).trim())}</h2>\n`;
        continue;
      }
      if (line.startsWith("# ")) {
        html += `<h1>${escapeHtml(line.slice(2).trim())}</h1>\n`;
        continue;
      }

      const boldMatch = line.match(/^\*\*(.+?):\*\*(.*)$/);
      if (boldMatch) {
        html += `<p><strong>${escapeHtml(boldMatch[1])}:</strong>${escapeHtml(boldMatch[2])}</p>\n`;
        continue;
      }

      if (line.startsWith("- ") || line.startsWith("* ")) {
        if (!inList) {
          html += "<ul>\n";
          inList = true;
        }
        html += `<li>${escapeHtml(line.slice(2).trim())}</li>\n`;
        continue;
      }

      if (line.trim() === "") {
        continue;
      }

      html += `<p>${escapeHtml(line.trim())}</p>\n`;
    }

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
        const result = getWordAtPosition(document, position);
        if (!result || !result.word || result.word.trim() === "") {
          return;
        }

        const word = result.word;
        const languageId = document.languageId;
        const cacheKey = `hover:${languageId}:${word}`;

        // Check cache first
        const cached = getCachedHover(cacheKey);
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
            buildQuickPrompt(word, languageId)
          );

          const explanation =
            chatCompletion.choices[0]?.message?.content ||
            "No explanation found.";

          // Append a clickable "deep dive" link at the bottom
          const args = JSON.stringify([word, languageId]);
          const markdownText = new vscode.MarkdownString(
            explanation +
              `\n\n---\n[🔍 Show detailed explanation](command:ai-powered-code-dictionary.deepDive?${encodeURIComponent(args)})`
          );
          markdownText.isTrusted = true;

          const hover = new vscode.Hover(markdownText);

          setCachedHover(cacheKey, hover);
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