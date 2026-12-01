# AI Chat Bot — Telegram bot version

Telegram bot for [ai-chat-bot-public](https://github.com/tunnabri-ops/ai-chat-bot-public)
(GitHub issue #19: "Telegram bot version"). It runs as a **Cloudflare Worker**
(free tier, no VPS, no server to maintain): Telegram sends each message to the
Worker as a webhook, the Worker asks the same chat provider the website uses,
and replies with Telegram `sendMessage`.

## How it works

```
You (Telegram) → Telegram webhook POST → Cloudflare Worker (worker.js)
  → provider chat API (same as the website) → Telegram sendMessage → You
```

**Provider flow — identical to the website** (`index.html`, `PROVIDERS` table).
Every provider is an OpenAI-compatible `POST` to a `/chat/completions`
endpoint (or `/openai` for the free gateway) with JSON body
`{ "model": "<model>", "messages": [...] }` and header
`Authorization: Bearer <key>` (keyed providers only). OpenRouter additionally
sends `X-Title: AI Chat Bot Public`. The reply is read from
`choices[0].message.content`. The site has no default provider — the user
picks one in Settings; the bot follows the same pattern and the provider is
chosen with the `PROVIDER` variable (see below).

| `PROVIDER` | Endpoint | Default model | Key needed? |
|---|---|---|---|
| `groq` | `https://api.groq.com/openai/v1/chat/completions` | `llama-3.3-70b-versatile` | Yes — free key from Groq console, no card |
| `openrouter` | `https://openrouter.ai/api/v1/chat/completions` | `meta-llama/llama-3.3-70b-instruct:free` | Yes — free key from openrouter.ai |
| `gemini` | `https://generativelanguage.googleapis.com/v1beta/openai/chat/completions` | `gemini-2.0-flash` | Yes — Google AI Studio free key, no card |
| `mistral` | `https://api.mistral.ai/v1/chat/completions` | `mistral-small-latest` | Yes — free key from Mistral |
| `llm7` | `https://api.llm7.io/v1/chat/completions` | `gpt-4o-mini` | No (shared anonymous daily quota) |
| `gateway` *(default)* | `https://text.pollinations.ai/openai` | `openai` | No — no key, no sign-up |
| `auto` | Tries Groq → OpenRouter → Gemini → Mistral → LLM7 → gateway, in the site's Auto-chain order | — | Keyed providers only when their key is set |

Ollama and Jan are **not** available in the bot: they run on `localhost`, which
a remote Worker cannot reach. The free gateway has the same plain-text GET
fallback the site uses if its POST endpoint does not answer.

**Bot behaviour**

- `/start`, `/help` — help message with the current provider.
- `/provider` — which provider is answering.
- `/reset` — forget this chat's conversation history.
- Any other text — answered by the provider. The last 6 exchanges per chat
  are kept in memory so the bot can follow up; this is best-effort — a Worker
  isolate can recycle at any time and the history resets (the bot still works
  statelessly). Long replies are split at Telegram's 4096-character limit.
- Photos, stickers, voice, etc. get a short "text only" reply.
- In groups the bot only sees what Telegram delivers to it: with BotFather's
  default group privacy it receives commands, mentions and replies, so it
  will not chatter on every group message.

## Setup

### 1. Create the bot with BotFather

1. In Telegram, open [@BotFather](https://t.me/BotFather) and send `/newbot`.
2. Follow the prompts (name, then a username ending in `bot`).
3. BotFather replies with a token like `123456789:AAE...` — **keep it secret**.
   It goes into the Worker as a secret, never into any file or chat.

### 2. Deploy the Worker

Prerequisites: [Node.js](https://nodejs.org/) 18+ and a free Cloudflare
account. No build step is needed.

```bash
cd telegram
npm install -g wrangler        # or: npx wrangler ...
npx wrangler login             # opens Cloudflare in your browser once
npx wrangler deploy            # deploys worker.js to *.workers.dev
```

The deploy prints a URL like `https://ai-chat-bot-telegram.<your-subdomain>.workers.dev`.
`GET /` on that URL answers "AI Chat Bot Telegram worker is running." — a
quick check that the deploy worked.

### 3. Set the secrets

```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN
# paste the BotFather token when prompted

# Only if you picked a keyed provider (groq / openrouter / gemini / mistral):
npx wrangler secret put PROVIDER_API_KEY
# paste that provider's free API key when prompted
```

Other settings live in `wrangler.toml` (`[vars]`):

- `PROVIDER` — default `gateway` (works with no key). Change to `groq`,
  `openrouter`, `gemini`, `mistral`, `llm7`, or `auto`, then redeploy.
- `PROVIDER_MODEL` / `PROVIDER_URL` — optional overrides for the pinned
  provider (any OpenAI-compatible `/v1/chat/completions` endpoint).
- `SYSTEM_PROMPT` — optional; default is the site's default style,
  "Reply clearly and helpfully."
- For `PROVIDER=auto`, set per-provider keys so the keyed providers in the
  chain can answer: `wrangler secret put KEY_GROQ`,
  `KEY_OPENROUTER`, `KEY_GEMINI`, `KEY_MISTRAL` (only the ones you have).
  Without a key, that provider is skipped in the chain.

### 4. Point Telegram at the Worker

With the deployed URL (replace `<WORKER_URL>` and `<BOT_TOKEN>`):

```bash
curl "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook?url=<WORKER_URL>"
```

Expected reply: `{"ok":true,"result":true,"description":"Webhook was set"}`.

Optional but recommended — verify the webhook really came from Telegram by
adding a secret (replace `<SECRET>` with a random string, e.g. from
`openssl rand -hex 16`):

```bash
npx wrangler secret put WEBHOOK_SECRET
curl "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook?url=<WORKER_URL>&secret_token=<SECRET>"
```

With `WEBHOOK_SECRET` set, the Worker rejects webhook calls that do not carry
the matching `X-Telegram-Bot-Api-Secret-Token` header.

### 5. Try it

Open your bot in Telegram, send `/start`, then ask it anything.

## Changing the provider later

Edit `PROVIDER` in `wrangler.toml` (and set `PROVIDER_API_KEY` if the new
provider needs one), then `npx wrangler deploy`. No webhook change is needed —
the URL stays the same.

## Troubleshooting

| Symptom | Likely cause / fix |
|---|---|
| Bot never replies | Webhook not set, or set to the wrong URL: check with `curl "https://api.telegram.org/bot<BOT_TOKEN>/getWebhookInfo"`. |
| "TELEGRAM_BOT_TOKEN is not set" in logs | `wrangler secret put TELEGRAM_BOT_TOKEN` was not run (or was run for the wrong environment). |
| "No reply — Groq: ..." / keyed provider error | Missing or wrong `PROVIDER_API_KEY` for that provider, or its free quota is exhausted. Switch `PROVIDER` to `gateway` or `llm7` to test without a key. |
| "No reply — none of the Auto-mode providers answered" | In `auto` mode no provider could answer — check the tried-list in the message, add the missing key(s), or pin `PROVIDER=gateway`. |
| Bot forgets the conversation | Expected: history lives in Worker memory only and resets when the isolate recycles. Send `/reset` to start fresh deliberately. |
| `wrangler deploy` fails | Run `npx wrangler login` again, and check `node --check worker.js` passes (see Tests below). |

View live logs with `npx wrangler tail`.

## Tests

No live Telegram or provider account is needed — the test mocks `fetch`:

```bash
node --check worker.js          # syntax check
node test-worker.mjs            # feeds fake Telegram updates with a mocked
                                # fetch and asserts sendMessage is called
```

The test covers: a normal message (provider reply is forwarded via
`sendMessage` to the right chat), `/start` (help text), `/provider`,
`/reset`, an unknown command, a non-text message, and the `GET /` health
check. It also asserts that with no `TELEGRAM_BOT_TOKEN` the Worker answers
500 instead of calling Telegram.

## Files

- `worker.js` — the Worker: webhook → provider → `sendMessage`.
- `wrangler.toml` — Worker config; placeholders only, no real tokens.
- `README-TELEGRAM.md` — this guide.
- `test-worker.mjs` — mocked-fetch test (see Tests above).
- `package.json` — marks the folder as ESM so `node --check` and the test
  can load `worker.js` directly.
