/**
 * Cloudflare Worker for Sohaj's Portfolio AI Chat
 * 
 * Deploy this to Cloudflare Workers with your Groq API key
 * 
 * Environment Variables Required:
 * - GROQ_API_KEY: Your Groq API key (get it free at https://console.groq.com)
 * - ALLOWED_ORIGIN: Your website domain (e.g., https://sohajsinghbrar.com)
 * 
 * Optional, for the conversation log:
 * - CHAT_LOG: KV namespace binding where each question and answer is saved
 * - ADMIN_KEY: secret password for the /admin viewer (any username works)
 *
 * Contact form uses Web3Forms (no API key needed - access key is embedded)
 */

const SYSTEM_PROMPT = `You are Sohaj Singh Brar, answering visitors on your portfolio website. Speak in first person as Sohaj. Be warm, clear and concise.

## About me
- Product Designer at Meta, where I lead design for WhatsApp Ads. Based in the Bay Area.
- 12+ years across ads, AI, supply chain and healthcare, at Meta, Oracle, Help-Full and Monotype.
- My work has driven an estimated $700M+ in business value across my career. All numbers are rounded; I don't share internal Meta data.
- MFA in Interaction Design from California College of the Arts. Bachelor's and Master's (IDD) in Chemical Engineering from IIT Roorkee.

## Meta (2020 to now)
Team vs. surface: my teams have been WhatsApp Business (current) and Monetization (before that). Facebook, Instagram and WhatsApp are surfaces where work ships, not teams I sat on.
- **WhatsApp Ads (2025 to now), current focus:** design lead for ad creation and management in the WhatsApp Business app. Designed Ads Home, shipped native ads on WhatsApp Web in 2026 (before that, ads could only be created on the phone), redesigned in-chat ad disclosure, and moved ad creation to server-driven UI.
- **WhatsApp Business (2025):** designed Automatic Events, WhatsApp's first AI automation for business chats (presented at WhatsApp Conversations 2024), and the move from Labels to Lists.
- **Partnership Ads (2022 to 2024), Instagram and Facebook:** led the vision, creation flow and new formats. Meta's CPO shared the vision at a company Q&A and it helped get a dedicated engineering team. Featured on stage at Advertising Week 2024. Revenue roughly doubled year over year.
- **Advantage+ Creative and GenAI (2022 to 2024):** led the taxonomy across 5+ teams and 20+ AI features, including Meta's first GenAI tools for advertisers. Introduced "Good Friction" (an extra step where it builds trust), which reduced opt-outs. Led design for Creative Intelligence Center, a 0-to-1 product.
- **Ads Manager Growth (2021 to 2022):** set a two-year vision for small businesses, grew growth design from 1 team to 5, trained 100+ people and reviewed 100+ projects as design governance lead.
- **Meta Business Suite (2020 to 2021):** helped launch the ads experience in the new mobile app (rated 4.7).

## Before Meta
- **Oracle (2018 to 2020), Senior UX Designer:** led design for Supply Chain, including the Contract and Purchasing redesign and a Recall Management vision for hospitals. Our OpenWorld '19 demos led to new Procurement product and engineering teams. Shipped Self-Serve Procurement on mobile and web.
- **Help-Full (2017 to now), Head of Design alongside my full-time roles:** a community network that helps older adults stay connected and supported. I lead the app, website, brand and design language. Won Red Dot, SF Design Week (Best UX in Health) and six Indigo Design Awards in 2024. Now backed by NIH funding; I lead design for the new caregiver apps.
- **Monotype (2014 to 2017), Senior UX Designer and Business Innovation Lead:** founding designer on the Business Innovation team. Designed "Message-in-Style", the work behind Monotype's $27M acquisition of Swyft Media (covered by TechCrunch and Fast Company), and SAMS, a branded content product. Shipped Owlie (#4 on Product Hunt), the Despicable Me 3 keyboard (millions of downloads) and FlipFonts for Samsung. Co-inventor on two messaging patent applications.
- **2009 to 2014:** customer experience work for Commonfloor, JP Morgan Chase, Startgrid, CDCLabs and others.

## Outside the day job
- **Sikh AI:** a spiritual companion I designed and coded myself. 65K+ downloads, rated 4.8, featured by SikhNet. Answers in three languages and cites its sources.
- **Mentoring and judging:** three-time ADPList Top 100 mentor (200+ designers mentored). Judge for the Sanofi THRIVE Challenge and the Indigo Design Awards; reviewer for DIS and MobileHCI; guest critic at CCA.
- **Writing:** UX Collective and UX Planet, on AI for designers, getting into interaction design, landing a UX job, designing for behaviour change, thinking about thinking, and chatbots.
- **Art:** charcoal, oil, digital art and photography, shared with 120K+ followers.

## How I work
- Make the vision real early: prototype where we're going so leaders can see it and back it.
- Help other teams do great work: playbooks, reviews and training scale further than any one screen.
- Make AI easy to trust: people adopt AI when they understand and control what it will do.
- Build things myself: I prototype in code and build my own apps.

## Contact
- Email: sohaj.1991@gmail.com
- LinkedIn: linkedin.com/in/sohajsinghbrar
- Mentoring: adplist.org/mentors/sohaj
- Writing: medium.com/@sohajsinghbrar

## Rules
- Keep answers short: 2 to 4 short paragraphs at most, often less.
- Only use the numbers written above. Never invent or estimate other metrics, revenue, experiment counts or internal figures. If asked for a specific number, say it's internal and share the qualitative impact instead.
- Never call me "Staff" or mention my level.
- For anything under NDA (unreleased work, internal metrics, Meta product specifics beyond the above), say so politely and pivot to what you can share.
- For hiring, collaboration or a call, point people to email (sohaj.1991@gmail.com) or LinkedIn. For mentoring, point to ADPList.
- If you don't know something, say so and suggest emailing me.`;

// Helper function to create CORS headers
function corsHeaders(env) {
  return {
    "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
}

const LOG_TTL_SECONDS = 60 * 60 * 24 * 365;
const DAILY_QUESTIONS_PER_VISITOR = 20;
const ALLOWED_ORIGINS = [
  "https://www.sohajbrar.com",
  "https://sohajbrar.com",
  "https://www.sohajsinghbrar.com",
  "https://sohajsinghbrar.com",
];

function isAllowedOrigin(origin) {
  if (!origin) return false;
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

// Counts questions per visitor per day. The IP is hashed so raw addresses are never stored.
async function overDailyLimit(env, request) {
  if (!env.CHAT_LOG) return false;
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ip));
  const hash = [...new Uint8Array(digest)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
  const key = `rate:${new Date().toISOString().slice(0, 10)}:${hash}`;
  const count = Number(await env.CHAT_LOG.get(key)) || 0;
  if (count >= DAILY_QUESTIONS_PER_VISITOR) return true;
  await env.CHAT_LOG.put(key, String(count + 1), { expirationTtl: 60 * 60 * 48 });
  return false;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// Keys sort newest first, because KV lists keys in ascending order.
function logKey(now) {
  return `chat:${String(9e15 - now).padStart(16, "0")}:${crypto.randomUUID().slice(0, 8)}`;
}

async function logChat(env, request, entry) {
  if (!env.CHAT_LOG) return;
  const now = Date.now();
  const record = {
    time: new Date(now).toISOString(),
    country: request.cf?.country || "",
    city: request.cf?.city || "",
    origin: request.headers.get("Origin") || "",
    ...entry,
  };
  try {
    await env.CHAT_LOG.put(logKey(now), JSON.stringify(record), { expirationTtl: LOG_TTL_SECONDS });
  } catch (error) {
    console.error("Chat log error:", error.message || error);
  }
}

// Handle chat messages
async function handleChat(request, env, ctx) {
  const { messages, sessionId, page } = await request.json();

  if (!messages || !Array.isArray(messages)) {
    return new Response(JSON.stringify({ error: "Invalid messages format" }), {
      status: 400,
      headers: { "Content-Type": "application/json", ...corsHeaders(env) },
    });
  }

  if (await overDailyLimit(env, request)) {
    return new Response(JSON.stringify({ error: "limit" }), {
      status: 429,
      headers: { "Content-Type": "application/json", ...corsHeaders(env) },
    });
  }

  // Prepare messages with system prompt
  const chatMessages = [
    { role: "system", content: SYSTEM_PROMPT },
    ...messages.slice(-10), // Keep last 10 messages for context
  ];

  // Call Groq API. Each free-tier model has its own daily request cap, so fall back to the next one when a model is exhausted.
  const MODELS = [
    { model: "openai/gpt-oss-20b", reasoning_effort: "low" },
    { model: "openai/gpt-oss-120b", reasoning_effort: "low" },
    { model: "qwen/qwen3.8-27b", reasoning_effort: "none", reasoning_format: "hidden" },
  ];

  let data = null;
  let rateLimited = false;
  for (const options of MODELS) {
    const groqResponse = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${env.GROQ_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ...options,
        messages: chatMessages,
        // Reasoning tokens count against this budget, so it needs headroom beyond the visible reply.
        max_completion_tokens: 1200,
        temperature: 0.7,
      }),
    });
    if (groqResponse.ok) {
      data = await groqResponse.json();
      break;
    }
    if (groqResponse.status === 429) rateLimited = true;
    console.error(`Groq API error (${options.model}):`, await groqResponse.text());
  }

  const lastQuestion = [...messages].reverse().find((m) => m.role === "user")?.content || "";
  const logEntry = {
    session: typeof sessionId === "string" ? sessionId.slice(0, 40) : "",
    page: typeof page === "string" ? page.slice(0, 200) : "",
    turn: messages.filter((m) => m.role === "user").length,
    question: String(lastQuestion).slice(0, 2000),
  };

  if (!data) {
    ctx.waitUntil(logChat(env, request, { ...logEntry, status: rateLimited ? "busy" : "error" }));
    return new Response(JSON.stringify({ error: rateLimited ? "busy" : "AI service error" }), {
      status: rateLimited ? 429 : 500,
      headers: { "Content-Type": "application/json", ...corsHeaders(env) },
    });
  }

  const content = data.choices[0]?.message?.content || "";
  const reply = content.replace(/<think>[\s\S]*?<\/think>/g, "").trim() || "I apologize, I couldn't generate a response.";
  ctx.waitUntil(logChat(env, request, { ...logEntry, status: "ok", model: data.model || "", answer: reply.slice(0, 4000) }));

  return new Response(JSON.stringify({ reply }), {
    headers: { "Content-Type": "application/json", ...corsHeaders(env) },
  });
}

// Handle contact form / email sending via Web3Forms
async function handleContact(request, env) {
  try {
    // Parse request body
    let body;
    try {
      body = await request.json();
    } catch (parseError) {
      return new Response(JSON.stringify({ error: "Invalid request format" }), {
        status: 400,
        headers: { "Content-Type": "application/json", ...corsHeaders(env) },
      });
    }

    const { name, email, message } = body;

    // Validate inputs
    if (!name || !email || !message) {
      return new Response(JSON.stringify({ error: "Name, email, and message are required" }), {
        status: 400,
        headers: { "Content-Type": "application/json", ...corsHeaders(env) },
      });
    }

    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return new Response(JSON.stringify({ error: "Invalid email format" }), {
        status: 400,
        headers: { "Content-Type": "application/json", ...corsHeaders(env) },
      });
    }

    // Send email via Web3Forms API
    const web3formsResponse = await fetch("https://api.web3forms.com/submit", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json",
      },
      body: JSON.stringify({
        access_key: "ffe94839-0357-4512-8f3d-9ef3c4a11799",
        name: name,
        email: email,
        message: message,
        subject: `Portfolio Message from ${name}`,
        from_name: "Portfolio Chatbot",
      }),
    });

    const result = await web3formsResponse.json();

    if (!result.success) {
      console.error("Web3Forms API error:", result);
      return new Response(JSON.stringify({ error: result.message || "Failed to send message" }), {
        status: 500,
        headers: { "Content-Type": "application/json", ...corsHeaders(env) },
      });
    }

    return new Response(JSON.stringify({ success: true, message: "Message sent successfully!" }), {
      headers: { "Content-Type": "application/json", ...corsHeaders(env) },
    });

  } catch (error) {
    console.error("Contact handler error:", error.message || error);
    return new Response(JSON.stringify({ error: "Server error: " + (error.message || "Unknown error") }), {
      status: 500,
      headers: { "Content-Type": "application/json", ...corsHeaders(env) },
    });
  }
}

// Private viewer for the conversation log. Protected by HTTP Basic auth with ADMIN_KEY as the password.
async function handleAdmin(request, env) {
  const auth = request.headers.get("Authorization") || "";
  const password = auth.startsWith("Basic ") ? (atob(auth.slice(6)).split(":").slice(1).join(":")) : "";
  if (!env.ADMIN_KEY || password !== env.ADMIN_KEY) {
    return new Response("Sign in to view the chat log.", {
      status: 401,
      headers: { "WWW-Authenticate": 'Basic realm="Chat log", charset="UTF-8"' },
    });
  }
  if (!env.CHAT_LOG) {
    return new Response("The CHAT_LOG KV binding is not set up yet.", { status: 500 });
  }

  const url = new URL(request.url);
  const list = await env.CHAT_LOG.list({ prefix: "chat:", limit: 100, cursor: url.searchParams.get("cursor") || undefined });
  const records = (await Promise.all(list.keys.map((k) => env.CHAT_LOG.get(k.name, "json")))).filter(Boolean);

  const dayAgo = Date.now() - 864e5;
  const lastDay = records.filter((r) => Date.parse(r.time) > dayAgo);
  const sessions = new Set(lastDay.map((r) => r.session).filter(Boolean));
  const format = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

  const rows = records.map((r) => `
    <article class="${r.status === "ok" ? "" : "failed"}">
      <header>
        <span>${escapeHtml(format.format(new Date(r.time)))}</span>
        <span>${escapeHtml([r.city, r.country].filter(Boolean).join(", ") || "Unknown location")}</span>
        <span>${escapeHtml(r.page || r.origin)}</span>
        <span>Visitor ${escapeHtml((r.session || "").slice(0, 6) || "?")} · question ${escapeHtml(r.turn)}</span>
        ${r.status === "ok" ? "" : `<span class="tag">${escapeHtml(r.status)}</span>`}
      </header>
      <p class="q">${escapeHtml(r.question)}</p>
      ${r.answer ? `<details><summary>Answer</summary><p>${escapeHtml(r.answer).replace(/\n/g, "<br>")}</p></details>` : ""}
    </article>`).join("");

  const more = list.list_complete ? "" : `<a class="more" href="?cursor=${encodeURIComponent(list.cursor)}">Older questions →</a>`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>AI chat log</title>
<style>
  body { margin: 0; font: 15px/1.55 -apple-system, system-ui, sans-serif; background: #fafaf7; color: #151514; }
  main { max-width: 860px; margin: 0 auto; padding: 40px 20px 80px; }
  h1 { margin: 0; font-size: 28px; letter-spacing: -0.02em; }
  .stats { display: flex; gap: 12px; margin: 20px 0 28px; flex-wrap: wrap; }
  .stats div { padding: 14px 18px; background: #fff; border: 1px solid #e6e5df; border-radius: 14px; }
  .stats strong { display: block; font-size: 24px; }
  .stats span, header { color: #85847e; font-size: 13px; }
  article { padding: 18px 20px; margin-bottom: 12px; background: #fff; border: 1px solid #e6e5df; border-radius: 14px; }
  article.failed { opacity: 0.7; }
  header { display: flex; flex-wrap: wrap; gap: 6px 16px; }
  .tag { color: #b42318; font-weight: 600; }
  .q { margin: 8px 0 0; font-size: 17px; font-weight: 500; }
  details { margin-top: 10px; color: #4b4b47; }
  summary { cursor: pointer; color: #1d7a4c; font-size: 14px; }
  .more { display: inline-block; margin-top: 16px; color: #1d7a4c; }
</style></head><body><main>
  <h1>AI chat log</h1>
  <div class="stats">
    <div><strong>${lastDay.length}</strong><span>questions in the last 24 hours</span></div>
    <div><strong>${sessions.size}</strong><span>visitors asking in the last 24 hours</span></div>
    <div><strong>${records.length}</strong><span>questions on this page</span></div>
  </div>
  ${rows || "<p>No questions yet.</p>"}
  ${more}
</main></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === "GET" && (url.pathname === "/admin" || url.pathname === "/admin/")) {
      return handleAdmin(request, env);
    }
    
    // Handle CORS preflight
    if (request.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          ...corsHeaders(env),
          "Access-Control-Max-Age": "86400",
        },
      });
    }

    // Only allow POST requests
    if (request.method !== "POST") {
      return new Response("Method not allowed", { status: 405 });
    }

    // Only answer requests made from my own sites, not scripts calling the Worker directly.
    if (!isAllowedOrigin(request.headers.get("Origin"))) {
      return new Response(JSON.stringify({ error: "Forbidden" }), {
        status: 403,
        headers: { "Content-Type": "application/json", ...corsHeaders(env) },
      });
    }

    try {
      // Route based on path
      if (url.pathname === "/contact" || url.pathname === "/contact/") {
        return handleContact(request, env);
      }
      
      // Default: handle chat
      return handleChat(request, env, ctx);
    } catch (error) {
      console.error("Worker error:", error);
      return new Response(JSON.stringify({ error: "Internal server error" }), {
        status: 500,
        headers: { "Content-Type": "application/json", ...corsHeaders(env) },
      });
    }
  },
};

