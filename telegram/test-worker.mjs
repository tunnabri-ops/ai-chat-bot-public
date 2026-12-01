/**
 * Test for worker.js — no live Telegram, provider, or Cloudflare account needed.
 *
 * global fetch is mocked:
 *   - https://api.telegram.org/...  -> recorded, answered {"ok": true}
 *   - provider chat endpoints       -> canned OpenAI-compatible JSON reply
 *
 * Run:  node test-worker.mjs
 * Exit code 0 = all checks passed.
 */
import worker from "./worker.js";

let failures = 0;
let telegramCalls = [];
let providerCalls = [];

const CANNED_REPLY = "Hello from the mocked provider.";

function resetMocks() {
  telegramCalls = [];
  providerCalls = [];
}

globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.startsWith("https://api.telegram.org/")) {
    telegramCalls.push({ url: u, body: JSON.parse(opts.body || "{}") });
    return { ok: true, status: 200, json: async () => ({ ok: true, result: {} }), text: async () => '{"ok":true}' };
  }
  // Any provider endpoint (groq/openrouter/gemini/mistral/llm7/gateway POST).
  providerCalls.push({ url: u, body: JSON.parse(opts.body || "{}") });
  return {
    ok: true,
    status: 200,
    json: async () => ({ choices: [{ message: { content: CANNED_REPLY } }] }),
    text: async () =>
      JSON.stringify({ choices: [{ message: { content: CANNED_REPLY } }] }),
  };
};

function check(name, cond, detail = "") {
  if (cond) {
    console.log("PASS: " + name);
  } else {
    failures++;
    console.log("FAIL: " + name + (detail ? " — " + detail : ""));
  }
}

const ENV = { TELEGRAM_BOT_TOKEN: "TEST_TOKEN", PROVIDER: "gateway" };

function update(text, chatId = 12345, extra = {}) {
  return {
    update_id: 1,
    message: {
      message_id: 1,
      chat: { id: chatId, type: "private" },
      text,
      ...extra,
    },
  };
}

async function postUpdate(body, env = ENV, headers = {}) {
  const req = new Request("https://worker.example/", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return worker.fetch(req, env);
}

// 1. Normal text message -> provider called with the site's request shape,
//    reply forwarded via Telegram sendMessage to the right chat.
resetMocks();
{
  const res = await postUpdate(update("What is 2+2?"));
  check("normal message: worker answers 200", res.status === 200, "got " + res.status);
  check("normal message: provider called once", providerCalls.length === 1, "got " + providerCalls.length);
  const pBody = providerCalls[0]?.body;
  check(
    "normal message: provider body is OpenAI-compatible {model, messages}",
    pBody && pBody.model === "openai" && Array.isArray(pBody.messages) &&
      pBody.messages.some((m) => m.role === "user" && m.content === "What is 2+2?"),
    JSON.stringify(pBody),
  );
  check("normal message: sendMessage called once", telegramCalls.length === 1, "got " + telegramCalls.length);
  const tg = telegramCalls[0]?.body;
  check(
    "normal message: sendMessage goes to chat 12345 with the provider reply",
    tg && tg.chat_id === 12345 && tg.text === CANNED_REPLY,
    JSON.stringify(tg),
  );
}

// 2. /start -> help text, no provider call.
resetMocks();
{
  const res = await postUpdate(update("/start"));
  check("/start: worker answers 200", res.status === 200, "got " + res.status);
  check("/start: provider NOT called", providerCalls.length === 0, "got " + providerCalls.length);
  check(
    "/start: help text sent via sendMessage",
    telegramCalls.length === 1 && /\/provider/.test(telegramCalls[0].body.text) && /\/reset/.test(telegramCalls[0].body.text),
    JSON.stringify(telegramCalls[0]?.body?.text),
  );
}

// 3. /help behaves like /start.
resetMocks();
{
  await postUpdate(update("/help"));
  check("/help: help text sent, provider NOT called", telegramCalls.length === 1 && providerCalls.length === 0);
}

// 4. /provider reports the configured provider.
resetMocks();
{
  await postUpdate(update("/provider"));
  check(
    "/provider: names the gateway provider",
    telegramCalls.length === 1 && /Free web gateway/i.test(telegramCalls[0].body.text),
    telegramCalls[0]?.body?.text,
  );
}

// 5. /reset clears history; a later message still works.
resetMocks();
{
  await postUpdate(update("remember this"));
  resetMocks();
  await postUpdate(update("/reset"));
  check("/reset: confirmation sent", telegramCalls.length === 1 && /cleared/i.test(telegramCalls[0].body.text));
  resetMocks();
  await postUpdate(update("fresh question"));
  check("/reset: chat still works after reset", telegramCalls.length === 1 && telegramCalls[0].body.text === CANNED_REPLY);
}

// 6. Unknown command -> short reply, no provider call.
resetMocks();
{
  await postUpdate(update("/bogus"));
  check(
    "unknown command: 'Unknown command' reply, provider NOT called",
    telegramCalls.length === 1 && /Unknown command/.test(telegramCalls[0].body.text) && providerCalls.length === 0,
  );
}

// 7. Non-text message (photo) -> text-only reply, no provider call.
resetMocks();
{
  const res = await postUpdate({ update_id: 2, message: { message_id: 2, chat: { id: 777, type: "private" }, photo: [{ file_id: "x" }] } });
  check("non-text: worker answers 200", res.status === 200, "got " + res.status);
  check(
    "non-text: text-only reply sent, provider NOT called",
    telegramCalls.length === 1 && /only answer text/i.test(telegramCalls[0].body.text) && providerCalls.length === 0,
    JSON.stringify(telegramCalls[0]?.body),
  );
}

// 8. Keyed provider: Groq sends Bearer key + model from the site's table.
resetMocks();
{
  const env = { TELEGRAM_BOT_TOKEN: "TEST_TOKEN", PROVIDER: "groq", PROVIDER_API_KEY: "TEST_GROQ_KEY" };
  await postUpdate(update("hi"), env);
  check("groq: provider URL is the site's Groq endpoint", providerCalls[0]?.url === "https://api.groq.com/openai/v1/chat/completions", providerCalls[0]?.url);
  check("groq: model is the site's default", providerCalls[0]?.body?.model === "llama-3.3-70b-versatile", providerCalls[0]?.body?.model);
  check("groq: reply forwarded", telegramCalls.length === 1 && telegramCalls[0].body.text === CANNED_REPLY);
}

// 9. Missing TELEGRAM_BOT_TOKEN -> 500, no Telegram call attempted.
resetMocks();
{
  const res = await postUpdate(update("hi"), { PROVIDER: "gateway" });
  check("missing token: worker answers 500", res.status === 500, "got " + res.status);
  check("missing token: no sendMessage attempted", telegramCalls.length === 0);
}

// 10. GET / health check.
{
  const res = await worker.fetch(new Request("https://worker.example/"), ENV);
  const text = await res.text();
  check("GET /: health text", res.status === 200 && /running/.test(text), res.status + " " + text);
}

// 11. Webhook secret: wrong/missing secret rejected when WEBHOOK_SECRET set.
{
  const env = { ...ENV, WEBHOOK_SECRET: "s3cr3t" };
  const bad = await postUpdate(update("hi"), env);
  check("webhook secret: request without secret -> 403", bad.status === 403, "got " + bad.status);
  const good = await postUpdate(update("hi"), env, { "X-Telegram-Bot-Api-Secret-Token": "s3cr3t" });
  check("webhook secret: request with correct secret -> 200", good.status === 200, "got " + good.status);
}

// 12. Long provider reply is split at Telegram's 4096-char limit.
resetMocks();
{
  const longReply = "x".repeat(9000);
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.startsWith("https://api.telegram.org/")) {
      telegramCalls.push({ url: u, body: JSON.parse(opts.body || "{}") });
      return { ok: true, status: 200, json: async () => ({ ok: true }), text: async () => '{"ok":true}' };
    }
    providerCalls.push({ url: u, body: JSON.parse(opts.body || "{}") });
    return {
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: longReply } }] }),
      text: async () => JSON.stringify({ choices: [{ message: { content: longReply } }] }),
    };
  };
  await postUpdate(update("long please"));
  const sizesOk = telegramCalls.length === 3 && telegramCalls.every((c) => c.body.text.length <= 4096);
  const joined = telegramCalls.map((c) => c.body.text).join("");
  check("long reply: split into 3 chunks of <=4096 chars", sizesOk, "chunks: " + telegramCalls.map((c) => c.body.text.length).join(","));
  check("long reply: chunks reassemble to the full reply", joined === longReply);
}

console.log(failures === 0 ? "\nAll checks passed." : "\n" + failures + " check(s) FAILED.");
process.exit(failures === 0 ? 0 : 1);
