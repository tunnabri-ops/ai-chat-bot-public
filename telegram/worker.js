/**
 * AI Chat Bot — Telegram bot version (GitHub issue #19)
 * Repo: tunnabri-ops/ai-chat-bot-public
 *
 * Cloudflare Worker (free tier, no VPS). Receives Telegram webhook updates,
 * calls the SAME provider chat APIs the website uses, and replies with
 * Telegram sendMessage.
 *
 * Provider flow — copied exactly from index.html on main (PROVIDERS table):
 *   Every provider is an OpenAI-compatible POST to <url>/chat/completions
 *   (or /openai for the free gateway) with JSON body
 *     { "model": "<model>", "messages": [{ "role": "user", "content": "..." }] }
 *   and header  Authorization: Bearer <key>  (only for keyed providers).
 *   OpenRouter additionally sends  X-Title: AI Chat Bot Public.
 *   The reply is read from  choices[0].message.content.
 *   On a non-2xx response the provider's error message is surfaced
 *   (j.error.message || j.error || "HTTP <status>").
 *
 * Providers (same ids, urls and default models as the site):
 *   groq       https://api.groq.com/openai/v1/chat/completions
 *              model llama-3.3-70b-versatile            (needs PROVIDER_API_KEY)
 *   openrouter https://openrouter.ai/api/v1/chat/completions
 *              model meta-llama/llama-3.3-70b-instruct:free (needs PROVIDER_API_KEY)
 *   gemini     https://generativelanguage.googleapis.com/v1beta/openai/chat/completions
 *              model gemini-2.0-flash                  (needs PROVIDER_API_KEY)
 *   mistral    https://api.mistral.ai/v1/chat/completions
 *              model mistral-small-latest               (needs PROVIDER_API_KEY)
 *   llm7       https://api.llm7.io/v1/chat/completions
 *              model gpt-4o-mini                       (no key)
 *   gateway    https://text.pollinations.ai/openai
 *              model openai                            (no key; GET fallback, as on the site)
 *
 * Ollama and Jan are NOT in this Worker: they run on localhost, which a
 * remote Worker cannot reach. The site's Auto chain order (minus the two
 * local providers) is kept for AUTO mode.
 *
 * The site has no default provider — the user picks one in Settings. The bot
 * follows the same pattern: the provider is chosen with the PROVIDER env var
 * (default "gateway", the keyless free gateway, so the bot works with no key
 * at all) and the key, if any, comes from the PROVIDER_API_KEY secret.
 *
 * Env vars / secrets (see README-TELEGRAM.md):
 *   TELEGRAM_BOT_TOKEN  (secret, required)  Bot token from @BotFather
 *   PROVIDER            (var)               groq | openrouter | gemini | mistral | llm7 | gateway
 *                                           | auto   (default: gateway)
 *   PROVIDER_API_KEY    (secret)            API key for the chosen keyed provider
 *   PROVIDER_MODEL      (var, optional)     Override the default model for PROVIDER
 *   PROVIDER_URL        (var, optional)     Override the endpoint URL (any
 *                                           OpenAI-compatible /v1/chat/completions)
 *   SYSTEM_PROMPT       (var, optional)     Default: the site's default style
 *                                           ("Reply clearly and helpfully.")
 *   WEBHOOK_SECRET      (secret, optional)  Must match the secret_token given
 *                                           to Telegram setWebhook; if set,
 *                                           requests without the matching
 *                                           X-Telegram-Bot-Api-Secret-Token
 *                                           header are rejected.
 *
 * Conversation context: kept in memory only (last 6 exchanges per chat, so
 * the bot can follow up). A Worker isolate can recycle at any time, so this
 * context is best-effort and may reset — the bot stays usable statelessly.
 *
 * No real tokens or keys are in this file. Placeholders only.
 */

const PROVIDERS = {
  groq: {
    name: "Groq",
    url: "https://api.groq.com/openai/v1/chat/completions",
    model: "llama-3.3-70b-versatile",
    needsKey: true,
    blurb: "Very fast hosted models. Free key from Groq's console — no card needed.",
  },
  openrouter: {
    name: "OpenRouter",
    url: "https://openrouter.ai/api/v1/chat/completions",
    model: "meta-llama/llama-3.3-70b-instruct:free",
    needsKey: true,
    blurb: "One key, many models, including free ones. Free key from openrouter.ai.",
  },
  gemini: {
    name: "Gemini",
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    model: "gemini-2.0-flash",
    needsKey: true,
    blurb: "Google AI Studio free key — no card needed. Model: Gemini Flash.",
  },
  mistral: {
    name: "Mistral",
    url: "https://api.mistral.ai/v1/chat/completions",
    model: "mistral-small-latest",
    needsKey: true,
    blurb: "Mistral's free mode. Needs your own free API key from Mistral.",
  },
  llm7: {
    name: "LLM7",
    url: "https://api.llm7.io/v1/chat/completions",
    model: "gpt-4o-mini",
    needsKey: false,
    blurb: "No key needed — shared anonymous daily quota, so it can run out.",
  },
  gateway: {
    name: "Free web gateway",
    short: "Free web gateway (text.pollinations.ai)",
    url: "https://text.pollinations.ai/openai",
    model: "openai",
    needsKey: false,
    blurb: "text.pollinations.ai — no key, no sign-up.",
  },
};

// Same order as the site's AUTO_ORDER, minus local-only Ollama and Jan.
const AUTO_ORDER = ["groq", "openrouter", "gemini", "mistral", "llm7", "gateway"];
const KEYED = ["groq", "openrouter", "gemini", "mistral"];

const DEFAULT_SYSTEM_PROMPT = "Reply clearly and helpfully.";
const PROVIDER_TIMEOUT_MS = 60000; // same 60s timeout the site uses for hosted providers
const TELEGRAM_MAX_MESSAGE = 4096;
const MAX_HISTORY_EXCHANGES = 6; // per chat, in-memory only (see header)

// chatId -> [{role, content}, ...] — best-effort, resets when the isolate recycles.
const histories = new Map();

function providerConfig(id, env) {
  const p = PROVIDERS[id];
  if (!p) return null;
  return {
    id,
    name: p.name,
    url: (id === (env.PROVIDER || "").trim() && env.PROVIDER_URL) || p.url,
    model: (id === (env.PROVIDER || "").trim() && env.PROVIDER_MODEL) || p.model,
    needsKey: p.needsKey,
  };
}

function fetchWithTimeout(url, opts, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...opts, signal: controller.signal }).finally(() =>
    clearTimeout(timer),
  );
}

/**
 * One provider call — mirrors callProvider() in index.html.
 * Returns { content, via } or throws an Error whose message names the provider.
 */
async function callProvider(id, messages, env) {
  const p = providerConfig(id, env);
  if (!p) throw new Error("Unknown provider: " + id);
  if (id === "gateway") return callGateway(messages);

  const headers = { "Content-Type": "application/json" };
  const key = (env.PROVIDER_API_KEY || "").trim();
  if (key) headers["Authorization"] = "Bearer " + key;
  if (id === "openrouter") headers["X-Title"] = "AI Chat Bot Public";

  const body = { model: p.model, messages };
  const res = await fetchWithTimeout(
    p.url,
    { method: "POST", headers, body: JSON.stringify(body) },
    PROVIDER_TIMEOUT_MS,
  );
  const txt = await res.text();
  if (!res.ok) {
    let msg = "HTTP " + res.status;
    try {
      const j = JSON.parse(txt);
      msg = (j.error && (j.error.message || j.error)) || msg;
    } catch {
      /* keep the HTTP status */
    }
    throw new Error(p.name + ": " + String(msg).slice(0, 220));
  }
  const j = JSON.parse(txt);
  const content =
    j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
  if (!content) throw new Error(p.name + ": empty reply");
  return { content, via: p.name + " · " + body.model };
}

/**
 * Free web gateway — mirrors callGateway() in index.html, including the
 * plain-text GET fallback when the POST endpoint does not answer.
 */
async function callGateway(messages) {
  const body = { model: "openai", messages };
  try {
    const res = await fetchWithTimeout(
      "https://text.pollinations.ai/openai",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      PROVIDER_TIMEOUT_MS,
    );
    if (!res.ok) throw new Error("gateway HTTP " + res.status);
    const j = await res.json();
    const content =
      j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
    if (!content) throw new Error("gateway empty reply");
    return { content, via: "Free web gateway (text.pollinations.ai) · openai" };
  } catch {
    const flat = messages
      .filter((m) => m.role !== "system")
      .map((m) => (m.role === "user" ? "User: " : "Assistant: ") + m.content)
      .join("\n");
    const sys =
      messages.length && messages[0].role === "system"
        ? messages[0].content.split("\n\n--- DOCUMENT ---")[0] + "\n\n"
        : "";
    const url =
      "https://text.pollinations.ai/" + encodeURIComponent(sys + flat + "\nAssistant:");
    const res = await fetchWithTimeout(url, {}, PROVIDER_TIMEOUT_MS);
    if (!res.ok) throw new Error("Free web gateway: HTTP " + res.status);
    const txt = await res.text();
    if (!txt || !txt.trim()) throw new Error("Free web gateway: empty reply");
    return { content: txt.trim(), via: "Free web gateway (text.pollinations.ai) · openai" };
  }
}

/**
 * Chat through the configured provider. PROVIDER=auto walks the site's Auto
 * chain (keyed providers are skipped when no key is set); any other value
 * pins one provider. Returns { content, via } or throws with a tried-list.
 */
async function chat(messages, env) {
  const provider = (env.PROVIDER || "gateway").trim().toLowerCase();
  if (provider === "auto") {
    const tried = [];
    const key = (env.PROVIDER_API_KEY || "").trim();
    for (const id of AUTO_ORDER) {
      // A single PROVIDER_API_KEY can only belong to one provider; in auto
      // mode it is used for the provider named by PROVIDER_KEY_FOR, if set.
      // Otherwise keyed providers are skipped unless their key is set via
      // per-provider secrets (see README-TELEGRAM.md).
      const perKey = (env["KEY_" + id.toUpperCase()] || "").trim();
      if (KEYED.includes(id) && !perKey && !(key && env.PROVIDER_KEY_FOR === id)) {
        tried.push(PROVIDERS[id].name + " (no key set)");
        continue;
      }
      const scopedEnv = {
        ...env,
        PROVIDER_API_KEY: perKey || (env.PROVIDER_KEY_FOR === id ? key : ""),
      };
      try {
        return await callProvider(id, messages, scopedEnv);
      } catch (err) {
        tried.push(PROVIDERS[id].name + " (" + String(err.message).slice(0, 90) + ")");
      }
    }
    throw new Error(
      "No reply — none of the Auto-mode providers answered. Tried in order: " +
        tried.join(" · ") +
        ".",
    );
  }
  if (!PROVIDERS[provider]) {
    throw new Error(
      "Unknown PROVIDER '" + provider + "'. Use one of: " +
        Object.keys(PROVIDERS).join(", ") + ", or auto.",
    );
  }
  return callProvider(provider, messages, env);
}

/* ---------------- Telegram ---------------- */

function telegramApi(token, method, payload) {
  return fetch("https://api.telegram.org/bot" + token + "/" + method, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

function splitTelegramMessage(text) {
  const chunks = [];
  let rest = text;
  while (rest.length > TELEGRAM_MAX_MESSAGE) {
    // Split on a newline near the limit when possible, else hard-split.
    let cut = rest.lastIndexOf("\n", TELEGRAM_MAX_MESSAGE);
    if (cut < TELEGRAM_MAX_MESSAGE / 2) cut = TELEGRAM_MAX_MESSAGE;
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, "");
  }
  if (rest) chunks.push(rest);
  return chunks;
}

async function sendMessage(token, chatId, text) {
  for (const chunk of splitTelegramMessage(text)) {
    const res = await telegramApi(token, "sendMessage", {
      chat_id: chatId,
      text: chunk,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error("Telegram sendMessage failed: HTTP " + res.status + " " + body.slice(0, 200));
    }
  }
}

function historyFor(chatId) {
  if (!histories.has(chatId)) histories.set(chatId, []);
  return histories.get(chatId);
}

function pushHistory(chatId, role, content) {
  const h = historyFor(chatId);
  h.push({ role, content });
  while (h.length > MAX_HISTORY_EXCHANGES * 2) h.shift();
}

function helpText(env) {
  const provider = (env.PROVIDER || "gateway").trim().toLowerCase();
  const label =
    provider === "auto"
      ? "Auto (Groq · OpenRouter · Gemini · Mistral · LLM7 · free gateway)"
      : (PROVIDERS[provider] ? PROVIDERS[provider].name : provider) +
        " · " +
        (providerConfig(provider, env)?.model || "");
  return (
    "AI Chat Bot — same chat providers as the website, here on Telegram.\n\n" +
    "Just send a message and I'll answer it.\n\n" +
    "Commands:\n" +
    "/start — show this help\n" +
    "/help — show this help\n" +
    "/provider — show which provider is answering\n" +
    "/reset — forget this chat's conversation history\n\n" +
    "Provider: " +
    label +
    "\n\n" +
    "Note: I only answer text messages. Conversation history is kept in memory " +
    "only and may reset."
  );
}

async function handleUpdate(update, env) {
  const token = (env.TELEGRAM_BOT_TOKEN || "").trim();
  if (!token) {
    return new Response(
      JSON.stringify({ error: "TELEGRAM_BOT_TOKEN is not set" }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }

  const message = update.message || update.edited_message;
  if (!message || !message.chat || typeof message.chat.id !== "number") {
    // Not a message update (e.g. callback query, channel post) — nothing to do.
    return new Response("ok");
  }
  const chatId = message.chat.id;
  const text = typeof message.text === "string" ? message.text.trim() : "";

  if (!text) {
    // Photo, sticker, voice, etc. — the bot only answers text.
    await sendMessage(
      token,
      chatId,
      "I can only answer text messages — send me a written question.",
    );
    return new Response("ok");
  }

  const command = text.split(/\s+/)[0].toLowerCase();

  if (command === "/start" || command === "/help") {
    await sendMessage(token, chatId, helpText(env));
    return new Response("ok");
  }
  if (command === "/reset") {
    histories.delete(chatId);
    await sendMessage(token, chatId, "Conversation history cleared. Send a message to start fresh.");
    return new Response("ok");
  }
  if (command === "/provider") {
    const provider = (env.PROVIDER || "gateway").trim().toLowerCase();
    const cfg = providerConfig(provider, env);
    const info =
      provider === "auto"
        ? "Auto mode — tries Groq, OpenRouter, Gemini, Mistral, LLM7, then the free gateway, in that order (keyed providers only when their key is set)."
        : cfg
          ? cfg.name + " · model " + cfg.model + (cfg.needsKey ? " (needs your API key)" : " (no key needed)")
          : "Unknown provider '" + provider + "'";
    await sendMessage(token, chatId, "Answering via: " + info);
    return new Response("ok");
  }
  if (command.startsWith("/")) {
    await sendMessage(token, chatId, "Unknown command. Try /help.");
    return new Response("ok");
  }

  // Normal chat message.
  const systemPrompt = (env.SYSTEM_PROMPT || DEFAULT_SYSTEM_PROMPT).trim() || DEFAULT_SYSTEM_PROMPT;
  const history = historyFor(chatId);
  const messages = [{ role: "system", content: systemPrompt }, ...history, { role: "user", content: text }];
  try {
    const res = await chat(messages, env);
    pushHistory(chatId, "user", text);
    pushHistory(chatId, "assistant", res.content);
    await sendMessage(token, chatId, res.content);
  } catch (err) {
    await sendMessage(
      token,
      chatId,
      "No reply — " + String(err && err.message ? err.message : err).slice(0, 500),
    );
  }
  return new Response("ok");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
      return new Response("AI Chat Bot Telegram worker is running.", {
        headers: { "Content-Type": "text/plain" },
      });
    }

    if (request.method !== "POST") {
      return new Response("Method not allowed", { status: 405 });
    }

    // Optional webhook-secret check (Telegram sends it when setWebhook was
    // called with secret_token). Only enforced when WEBHOOK_SECRET is set.
    if (env.WEBHOOK_SECRET) {
      const got = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
      if (got !== env.WEBHOOK_SECRET) {
        return new Response("Forbidden", { status: 403 });
      }
    }

    let update;
    try {
      update = await request.json();
    } catch {
      return new Response("Bad request: expected a JSON Telegram update", { status: 400 });
    }
    return handleUpdate(update, env);
  },
};
