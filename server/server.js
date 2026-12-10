// KINO SHIBIYA STORE – order bot (no npm packages needed, Node 18+)
// Env vars on Render: TELEGRAM_BOT_TOKEN, CHAT_ID (comma-separated for several chats)
const http = require("http");
const TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";
const CHATS = (process.env.CHAT_ID || "").split(",").map(s => s.trim()).filter(Boolean);
const ORIGINS = (process.env.ALLOWED_ORIGINS || "https://kino-shibiya.onrender.com").split(",").map(s => s.trim());
const TG = m => `https://api.telegram.org/bot${TOKEN}/${m}`;
const MAX = 6 * 1024 * 1024;            // max request body (base64 photo)
const hits = new Map();                  // simple rate limit: 8 orders / 10 min / IP

function cors(req, res) {
  const o = req.headers.origin || "";
  if (ORIGINS.includes(o) || ORIGINS.includes("*")) res.setHeader("Access-Control-Allow-Origin", o || "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}
function send(res, code, obj) { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" }); res.end(JSON.stringify(obj)); }
function limited(ip) {
  const now = Date.now(), arr = (hits.get(ip) || []).filter(t => now - t < 600000);
  arr.push(now); hits.set(ip, arr); return arr.length > 8;
}
const clean = (v, n) => String(v == null ? "" : v).replace(/[<>]/g, "").slice(0, n);

async function forward(order) {
  const lines = (Array.isArray(order.items) ? order.items : []).slice(0, 50)
    .map(i => `• ${clean(i.name, 120)} x${Math.max(1, parseInt(i.qty) || 1)} = ${clean(i.sum, 20)} USD`);
  const caption = [
    "🛍 KINO SHIBIYA ORDER",
    ...lines,
    `💰 Total: ${clean(order.total, 20)} USD`,
    `💳 Payment: KHQR Maybank`,
    `👤 ${clean(order.name, 80)}`,
    `📞 ${clean(order.phone, 40)}`,
    `📍 ${clean(order.address, 300)}`,
    `🕒 ${new Date().toLocaleString("en-GB", { timeZone: "Asia/Phnom_Penh" })}`
  ].join("\n").slice(0, 1000);

  const m = /^data:(image\/(jpeg|png|webp));base64,(.+)$/.exec(order.photo || "");
  for (const chat of CHATS) {
    if (m) {
      const fd = new FormData();
      fd.append("chat_id", chat);
      fd.append("caption", caption);
      fd.append("photo", new Blob([Buffer.from(m[3], "base64")], { type: m[1] }), "receipt.jpg");
      const r = await fetch(TG("sendPhoto"), { method: "POST", body: fd }).then(r => r.json());
      if (!r.ok) throw new Error(r.description || "sendPhoto failed");
    } else {
      const r = await fetch(TG("sendMessage"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: chat, text: caption }) }).then(r => r.json());
      if (!r.ok) throw new Error(r.description || "sendMessage failed");
    }
  }
}

http.createServer(async (req, res) => {
  cors(req, res);
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
  const url = new URL(req.url, "http://x");

  if (url.pathname === "/" || url.pathname === "/health") return send(res, 200, { ok: true, bot: !!TOKEN, chats: CHATS.length });

  // Setup helper: shows chats that messaged the bot. Works only until CHAT_ID is set.
  if (url.pathname === "/chatid") {
    if (CHATS.length) return send(res, 403, { ok: false, error: "CHAT_ID already set" });
    if (!TOKEN) return send(res, 500, { ok: false, error: "TELEGRAM_BOT_TOKEN missing" });
    const r = await fetch(TG("getUpdates")).then(r => r.json()).catch(() => ({}));
    const seen = {};
    for (const u of r.result || []) {
      const c = (u.message || u.my_chat_member || u.channel_post || {}).chat;
      if (c) seen[c.id] = c.title || [c.first_name, c.last_name].filter(Boolean).join(" ") || c.username;
    }
    return send(res, 200, { ok: true, chats: seen, hint: "Copy the id number into CHAT_ID on Render" });
  }

  if (url.pathname === "/order" && req.method === "POST") {
    if (!TOKEN || !CHATS.length) return send(res, 503, { ok: false, error: "bot not configured" });
    const ip = (req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0];
    if (limited(ip)) return send(res, 429, { ok: false, error: "too many orders, try later" });
    let size = 0, body = "";
    req.setEncoding("utf8");
    req.on("data", d => { size += d.length; if (size > MAX) { send(res, 413, { ok: false, error: "photo too large" }); req.destroy(); } else body += d; });
    req.on("end", async () => {
      if (res.writableEnded) return;
      try {
        const o = JSON.parse(body);
        if (!o.name || !o.phone || !o.photo) return send(res, 400, { ok: false, error: "name, phone and receipt photo are required" });
        await forward(o);
        send(res, 200, { ok: true });
      } catch (e) { console.error(e); send(res, 500, { ok: false, error: "could not send to Telegram" }); }
    });
    return;
  }
  send(res, 404, { ok: false });
}).listen(process.env.PORT || 10000, () => console.log("kino-order-bot ready"));
