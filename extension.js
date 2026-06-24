const vscode = require("vscode");
const Groq = require("groq-sdk");

// Initialize Groq (Temporarily add your key here to test it)
const groq = new Groq({
  apiKey: "gsk_REMOVED",
});

function activate(context) {
  console.log("AI-Powered Code Dictionary is now active!");

  // Register a provider that triggers when hovering over HTML or CSS files
  let hoverProvider = vscode.languages.registerHoverProvider(["html", "css"], {
    async provideHover(document, position, token) {
      // 1. Grab the exact word under the user's mouse cursor
      const range = document.getWordRangeAtPosition(position);
      const word = document.getText(range);

      // If the mouse is just hovering over empty space, do nothing
      if (!word || word.trim() === "") {
        return;
      }

      try {
        // 2. Fire a quick, low-token request to Groq
        const chatCompletion = await groq.chat.completions.create({
          messages: [
            {
              role: "system",
              content:
                "You are a friendly, beginner-focused coding dictionary. Explain the element or attribute provided in the prompt. Give a 1-sentence plain English explanation, followed by a brief 2-3 line markdown code example of usage. Keep it incredibly brief.",
            },
            {
              role: "user",
              content: `Explain: ${word}`,
            },
          ],
          model: "llama-3.1-8b-instant",
          max_tokens: 150, // Strict limit to keep things blazing fast and save your API limits
        });

        const explanation =
          chatCompletion.choices[0]?.message?.content ||
          "No explanation found.";

        // 3. Return the AI's response as a Markdown tooltip
        const markdownText = new vscode.MarkdownString(explanation);

        // This allows code blocks inside the markdown to render beautifully
        markdownText.isTrusted = true;

        return new vscode.Hover(markdownText);
      } catch (error) {
        console.error("Groq API Error:", error);
        return new vscode.Hover(
          "*(AI Dictionary could not fetch definition right now)*",
        );
      }
    },
  });

  context.subscriptions.push(hoverProvider);
}

function deactivate() {}

module.exports = {
  activate,
  deactivate,
};
