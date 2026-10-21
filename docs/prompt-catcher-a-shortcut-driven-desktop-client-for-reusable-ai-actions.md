# Prompt Catcher: A Shortcut-Driven Desktop Client for Reusable AI Actions

## What Prompt Catcher Is

I want to show you Prompt Catcher, a desktop client for reusing prompt templates. Instead of opening a chat and rebuilding the same instruction every time, I keep a library of reusable actions and launch them with a keyboard shortcut.

The application opens on a dark workspace with an **Actions** list on the left and a chat area in the center. The action list can contain ordinary chat, web research, translation, text improvement, screenshot analysis, and other specialized tasks. In my setup, the central chat view also makes the global shortcut clear: I can press `Control + Space` to open the actions globally, or pick an action from the sidebar and begin there.

![Prompt Catcher’s action library and chat workspace](assets/e49l8shd-prompt_catcher_workspace.png)

The useful idea is that an action is more than a saved sentence. It is a reusable prompt definition with an input, optional parameters, and a shortcut. I can select text in another application, press the appropriate hotkey, and pass that selection into the action. That is the pattern I use throughout the demonstration: select something, invoke an action, and receive the result without manually copying the prompt into a separate chatbot.

The application can also be used as a regular chatbot. The always-available `Action Chat` gives me a place to type whatever I want, while the more specialized actions make repeatable tasks—translation, webpage summaries, transcript reading, or screenshot explanation—available with the same shortcut-driven workflow.

---

## Build and Customize Prompt Templates

I can edit any prompt template from the action library. For example, I open my translation action and change both the prompt and the shortcut used to launch it.

![Editing a reusable translation action in PromptCatcher](assets/e49l8shd-promptcatcher_edit_action_translation_service.png)

The translation template has a clear input location. In practical terms, I select the text I want to translate, press the action’s hotkey, and Prompt Catcher inserts that selection into the template. The placeholder is written as:

```text
{{input}}
```

Every template needs an input. It is the text I select before pressing the hotkey. The rest of the template can describe how that input should be handled.

The translation action also demonstrates optional parameters. I can choose the target language—English, German, Russian, Spanish, or French—and I can choose the tone of the translation. That means I do not need five nearly identical actions just because the destination language changes; I can keep the instruction in one action and supply the parameter when I run it.

I can also create my own action rather than editing an existing one. The **Add Action** dialog asks for an action name and a prompt, offers a hotkey field, and exposes settings such as reasoning effort and feature modes.

![Creating a new action with an input placeholder in PromptCatcher](assets/e49l8shd-promptcatcher_add_action_dialog.png)

The dialog itself explains the important rule: use `{{input}}` where the selected text should be inserted. I can leave the hotkey optional while I am experimenting, or record one so the action becomes a fast, repeatable command. After saving, the new action appears alongside the existing actions in the library.

This is the part of Prompt Catcher I find most useful: I can turn a prompt I repeat regularly into a named action, give it a shortcut, and keep its variable pieces as parameters instead of rewriting the whole instruction every time.

---

## Use Prompt Catcher as a Chatbot and Web Research Assistant

I can use Prompt Catcher simply as a chatbot, but the specialized tools are where the workflow becomes more interesting. Among the available capabilities are web search and an embedded browser that can open and read webpages.

For a normal webpage, I can go to the page, select the appropriate action, and let Prompt Catcher produce a summary. In the demonstration I open a Python documentation page first:

![A webpage opened for research before summarization](assets/e49l8shd-python_subprocess_docs_research.png)

I then invoke my webpage-summary action. Prompt Catcher activates immediately and returns a concise explanation of the page’s purpose, a summary, and key points rather than making me read the whole document manually.

![A webpage summary inside Prompt Catcher](assets/e49l8shd-prompt_catcher_webpage_summary.png)

The embedded browser matters when the page is not freely readable from the outside. Some pages require authentication in the browser session. If Prompt Catcher cannot retrieve enough content automatically, I can authenticate manually on the page, wait for the content to render, and press **Capture**. That captures the rendered page content for the action to process.

So the workflow has two paths:

1. Let Prompt Catcher search for and retrieve the page automatically.
2. If retrieval fails or authentication is needed, open the page in the built-in browser, sign in myself when necessary, wait for the content to appear, and use **Capture** manually.

I point this out because the tool is not limited to public, copyable text. When the automatic request cannot get the content, I still have a manual way to provide the authenticated, rendered page to the action. The result is the same basic interaction: I ask for a summary or analysis, and Prompt Catcher works from the page that I selected.

---

## Summarize YouTube Pages and Fact-Check Claims

The same shortcut-driven idea works on YouTube. I go to a YouTube page, select a short video, and press the action hotkey. Prompt Catcher recognizes that this is a video, requests its transcript, and returns an excerpt or summary of what the video says.

![PromptCatcher generating a structured summary of a YouTube Short.](assets/e49l8shd-promptcatcher_youtube_summary.png)

Once the transcript-based summary is available, I can continue in the same conversation. I do not need to start over or copy the claims into another tool. I simply ask a follow-up question—in my example, whether Prompt Catcher can fact-check the author’s claims.

![PromptCatcher interface initiating a web search to fact-check video claims.](assets/e49l8shd-prompt_catcher_fact_check_web_search.png)

Prompt Catcher then performs a web search and requests supporting webpages. It compares the claims with the material it can retrieve and presents a qualified conclusion. In this example, the result says that the speaker is broadly right to question a high-earners’ income-tax share as a standalone measure of Germany’s overall fiscal burden, but that several numerical claims are not sufficiently supported or depend on how the statistics are defined.

![The fact-check result and its qualified bottom line](assets/e49l8shd-promptcatcher_fact_check_result.png)

The demonstration also shows an important limitation and a useful recovery path. Sometimes a page does not load correctly, is unavailable, or does not expose enough content to the automatic fetch. In that case, I can open the page in Prompt Catcher’s internal browser, authenticate manually if required, and capture the rendered content. The tool can then continue the fact-check from that captured page.

The practical sequence is therefore:

1. Run the webpage action on the YouTube page.
2. Let Prompt Catcher retrieve the transcript and summarize the video.
3. Ask a follow-up question about the claims.
4. Let it search the web and retrieve relevant pages.
5. Inspect the result as a qualified analysis rather than treating the original video’s numbers as automatically verified.

That last point is important in my example. Prompt Catcher does not merely repeat the video; it separates the direction of the argument from the strength of the evidence and calls out where the conclusion is too sweeping.

---

## Analyze Screenshots with OCR and Visual Explanation

Another useful case is analyzing a screenshot. I go to Twitter/X, where posts often contain diagrams, and choose an image that I want to understand. I do not always remember the hotkey, so Prompt Catcher provides a popup action selector. I open it, browse the available actions, and choose the screenshot-analysis action.

![Selecting Screenshot Explanation from the action picker](assets/e49l8shd-screenshot_explanation_action_picker.png)

After selecting the action, I draw a capture region around the image and press **Enter**. The selection is deliberately limited to the diagram rather than the whole browser page.

![Selecting the diagram to capture](assets/e49l8shd-screenshot_selection_diagram.png)

Prompt Catcher then treats the captured image as the input. It can read text from the image and describe what is visible. In the result, it reports the diagram’s structure, extracts the visible labels—`GETTING CLIENTS` and `BUILDING ANOTHER FEATURE`—and lists the key visual elements: the two outlined doorways, one person at the first doorway, and a large crowd waiting at the second.

![OCR and visual description generated by PromptCatcher](assets/e49l8shd-promptcatcher_screenshot_ocr_explanation.png)

I can continue asking questions about the same image. In my example, I ask what the joke is about. Prompt Catcher explains that the labels are intentionally reversed from what we would normally expect: one person is waiting at “Getting Clients,” while a large crowd is waiting at “Building Another Feature.” The joke is about how product teams can attract a lot of enthusiasm around building features while neglecting the harder, more important work of finding actual customers.

![Prompt Catcher explains the visual joke](assets/e49l8shd-prompt_catcher_explains_visual_joke.png)

This shows the two layers of screenshot analysis in the application:

- **OCR and description:** extract text and identify the image’s visible structure.
- **Follow-up reasoning:** answer a question about the meaning or joke in the image.

The image does not have to be a polished chart. The same workflow can start from a diagram, a screenshot, or another visual that I want the chatbot to inspect.

---

## Closing Takeaway

That is Prompt Catcher in a fairly short tour. I can save prompt templates as actions, launch them with hotkeys, pass selected text through `{{input}}`, add parameters, use an always-available chat, search and read webpages, summarize YouTube transcripts, fact-check claims, and analyze screenshots with OCR and visual explanations.

I wanted to present the range of things it can do without making this longer than necessary. Thanks everyone for your attention.