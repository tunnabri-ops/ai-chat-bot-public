# AI Chat Bot — Public

A free AI chat bot in Bangla and English that runs entirely in your browser.
No sign-up, no account, no server of its own — and no Muse API anywhere.
Just open the page and start chatting.

**Live demo:** https://tunnabri-ops.github.io/ai-chat-bot-public/

## What it is

A single-file web app (`index.html`) for chatting with large language models.
You ask in English or বাংলায়, and the bot answers through one of the
providers in its Auto chain. With no key saved at all, Auto still answers
through the free web gateway, so it works for a first-time visitor with
nothing to set up.

The interface and features follow patterns from public open-source projects
(LibreChat, NextChat, LobeChat, AnythingLLM, Dify, FastGPT, Chatbox, Msty,
Onyx) — see the in-app "Built from open-source repos" section for the full
list and what each one inspired.

## Providers (Auto chain, tried in order)

| Provider | Needs a key? | Notes |
|---|---|---|
| Ollama | No | Local, `llama3.1` — only answers when Ollama runs on the same device |
| Jan | No | Local app, same-device only |
| Groq | Yes, free | `llama-3.3-70b-versatile` — very fast; free key, no card needed |
| OpenRouter | Yes, free | `meta-llama/llama-3.3-70b-instruct:free` — one key, many models |
| Gemini | Yes, free | `gemini-2.0-flash` — Google AI Studio free key, no card needed |
| Mistral | Yes, free | `mistral-small-latest` — free mode, your own key |
| LLM7 | No | Shared anonymous daily quota; when it runs out, Auto moves on |
| Free web gateway (text.pollinations.ai) | No | Last stop in the chain — no key, no sign-up, can be slow at busy times |

Images are generated through `image.pollinations.ai` (a watermark or a slower
model can appear on the free tier). Pick a single provider instead of Auto
from the provider menu, or add your free keys in Settings — each key is sent
only to its own provider.

> Not used: GitHub Models (retired 30 July 2026), and Hugging Face,
> SambaNova and Cerebras (their free, card-free tiers have ended).

## Features

- **Chat in Bangla and English** — answers follow the language you write in
- **Personas** — teacher (slow, simple Bangla, step by step), friend, storyteller,
  coding mentor, English teacher — plus a builder for your own custom persona
- **Prompt library** — ready-made prompts in Bangla and English for coding,
  study and writing; tap one, edit the `[bracketed]` parts, send
- **AI tools** — translate to Bangla / to English, paraphrase, spelling and
  grammar fix
- **Chat with your documents** — attach `.txt`, `.md` or `.pdf` and get answers
  only from that file, entirely in your browser (PDF reading via PDF.js)
- **Image generation** — ask for a picture; everything generated collects in
  the image gallery for the session
- **Voice input and voice call** — mic button (browser speech recognition) and
  a hands-free call mode: speak, hear the reply, speak again
- **Morning briefing** — today's weather plus fresh headlines in one chat
  (default city: Dhaka; type another city name first to change it)
- **Code studio** — write HTML, CSS and JavaScript in three tabs; the live
  preview rebuilds as you type inside a sandboxed frame
- **Long memory (optional, off by default)** — the bot can remember facts you
  give it (your name, how you want answers). Stored only in your browser.
  Start a message with `Remember:` to save a fact, or add one in Settings
- **Export** — save a chat as `.md` or `.txt`, or share it
- **Light / Dark / System theme** — top-bar button cycles System → Light →
  Dark, or pick one in Settings; your choice is saved in the browser and
  applied before the page paints, so there is no flash of the wrong theme
- **Chrome extension version** — the same bot as a toolbar popup, downloadable
  as a `.zip` from inside the page (load unpacked in `chrome://extensions`)

## Privacy

- **No account, no sign-up, no server.** There is no backend to send your
  chats to — messages go straight from your browser to the provider you chose.
- **API keys live only in the open page** (in memory). Reload the page and
  every key is cleared.
- **Chats vanish on reload.** Chat history, personas, the image gallery and
  the extension popup all clear when the page closes. Only the optional long
  memory facts stay, in your browser's `localStorage`, and only while memory
  is switched on — with a "Forget everything" button in Settings.
- **Keys are never shared between providers.** Each key is sent only to its
  own provider.

## How to use

Just open the live demo and type a message. No setup needed.

To use a keyed provider, open **Settings** (gear icon, top right), paste your
free API key for that provider, and pick it from the provider menu — or leave
**Auto** on and let the chain try each provider in turn.

## How to run it yourself

There is no build step and no backend. The whole app is one static file.

```bash
# Option 1: open it directly
open index.html            # or double-click it in your file manager

# Option 2: serve it locally (any static server works)
python3 -m http.server 8000
# then visit http://localhost:8000
```

The only external script is PDF.js from cdnjs (for reading attached PDFs).
Everything else is plain HTML, CSS and JavaScript in the file.

`ai-chat-bot-public.html` is an identical copy of `index.html`, kept under
the project's public name.

## Roadmap

- [x] Light/Dark theme toggle ([#20](https://github.com/tunnabri-ops/ai-chat-bot-public/issues/20)) — done in code (top-bar cycle, Settings picker, saved choice, no-flash apply)
- [ ] Telegram bot version ([#19](https://github.com/tunnabri-ops/ai-chat-bot-public/issues/19))
- [ ] PWA — install on a phone like an app ([#21](https://github.com/tunnabri-ops/ai-chat-bot-public/issues/21))
- [ ] Voice note — send a voice message, get a written reply ([#22](https://github.com/tunnabri-ops/ai-chat-bot-public/issues/22))

## Contributing

Issues and pull requests are welcome. The app is a single HTML file, so a
change is usually one edit to `index.html` — please keep `index.html` and
`ai-chat-bot-public.html` identical, and keep the no-Muse-API, no-backend,
keys-only-in-memory rules intact.

## License

MIT — see [LICENSE](LICENSE).
