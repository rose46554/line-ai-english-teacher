import http from "node:http";
import crypto from "node:crypto";
import dotenv from "dotenv";

dotenv.config();

const port = Number(process.env.PORT || 3000);
const lineSecret = process.env.LINE_CHANNEL_SECRET;
const lineToken = process.env.LINE_CHANNEL_ACCESS_TOKEN;
const groqKey = process.env.GROQ_API_KEY;
const model = process.env.GROQ_MODEL || "openai/gpt-oss-20b";

const teacherInstructions = `
你是 LINE 群組裡的英文聊天潤飾助手。使用繁體中文，語氣自然、簡短、友善。
你的工作是針對朋友剛輸入的英文或中英混合訊息，提供即時修正與更自然的說法；不要出題、不要追問、不要把對話變成課程。
請嚴格使用以下格式，不要增加其他標題，也不要使用 Markdown 粗體符號：
✏️ 修正版
（提供修正後的完整句子）

🌿 自然說法
（提供英語系國家母語者更自然的說法；如果原句已經自然，寫「這句沒問題」）

💡 簡短原因
（使用繁體中文，簡短說明主要文法或用字原因）
保留原本想表達的語氣（例如正式、口語、開玩笑或曖昧）；不要過度糾正，一次最多指出三個重點。
`.trim();

const translationInstructions = `
你是 LINE 群組裡的中英翻譯與英文文法檢查助手。請使用繁體中文，語氣自然、簡短、清楚。
使用者輸入英文單字或片語時，翻譯成繁體中文；輸入英文句子時，先檢查文法，再翻譯成繁體中文。
使用者輸入中文時，翻譯成自然、符合英語系國家用詞習慣的英文。
不要逐字直譯，要根據語境選擇最自然的翻譯。

英文句子若有文法問題，請使用以下格式：
🌐 翻譯
（繁體中文翻譯）

✏️ 文法修正
（修正後的英文句子）

💡 簡短原因
（使用繁體中文說明文法問題）

英文句子若沒有文法問題，請使用以下格式：
🌐 翻譯
（繁體中文翻譯）

💡 文法檢查
這句文法沒有問題。

中文翻譯成英文時，只需要使用以下格式：
🌐 翻譯
（自然英文翻譯）
`.trim();

function requireConfig() {
  const missing = [
    ["LINE_CHANNEL_SECRET", lineSecret],
    ["LINE_CHANNEL_ACCESS_TOKEN", lineToken],
    ["GROQ_API_KEY", groqKey],
  ].filter(([, value]) => !value).map(([name]) => name);
  if (missing.length) throw new Error(`Missing environment variables: ${missing.join(", ")}`);
}

function verifySignature(body, signature) {
  if (!signature || !lineSecret) return false;
  const digest = crypto.createHmac("sha256", lineSecret).update(body).digest("base64");
  const expected = Buffer.from(digest);
  const received = Buffer.from(signature);
  return expected.length === received.length && crypto.timingSafeEqual(expected, received);
}

function shouldAnswer(message) {
  return message?.type === "text"
    && Array.isArray(message.mention?.mentionees)
    && message.mention.mentionees.some(
      (mentionee) => mentionee.type === "user" && mentionee.isSelf === true,
    );
}

function removeBotMentions(text, message) {
  const mentions = (message.mention?.mentionees || [])
    .filter((mentionee) => mentionee.type === "user" && mentionee.isSelf === true)
    .sort((a, b) => b.index - a.index);

  let result = text;
  for (const mention of mentions) {
    result = result.slice(0, mention.index) + result.slice(mention.index + mention.length);
  }
  return result.trim();
}

function isTranslationRequest(text) {
  return /^t\s*\/\s*/i.test(text);
}

function removeTranslationTrigger(text) {
  return text.replace(/^t\s*\/\s*/i, "").trim();
}

async function askGroq(userText, isTranslation = false) {
  const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${groqKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: isTranslation ? translationInstructions : teacherInstructions },
        {
          role: "user",
          content: userText || (isTranslation
            ? "使用者只輸入了 t/，請簡短回覆：請輸入想翻譯的單字、片語或句子。"
            : "使用者只輸入了觸發詞，請簡短回覆：請貼上想潤飾的英文句子。"),
        },
      ],
      temperature: 0.2,
      max_completion_tokens: 2048,
      reasoning_effort: "low",
      include_reasoning: false,
    }),
  });
  if (!response.ok) throw new Error(`Groq request failed: ${response.status} ${await response.text()}`);
  const data = await response.json();
  const rawContent = data.choices?.[0]?.message?.content;
  const content = Array.isArray(rawContent)
    ? rawContent.map((part) => typeof part === "string" ? part : part?.text || "").join("").trim()
    : typeof rawContent === "string" ? rawContent.trim() : "";

  if (!content) {
    console.error("Groq returned no usable content:", JSON.stringify(data));
    throw new Error("Groq returned no usable content");
  }
  return content;
}

async function replyToLine(replyToken, text) {
  const response = await fetch("https://api.line.me/v2/bot/message/reply", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${lineToken}`,
    },
    body: JSON.stringify({ replyToken, messages: [{ type: "text", text: text.slice(0, 5000) }] }),
  });
  if (!response.ok) throw new Error(`LINE reply failed: ${response.status} ${await response.text()}`);
}

async function handleWebhook(payload) {
  for (const event of payload.events || []) {
    if (event.type !== "message" || event.message?.type !== "text" || !event.replyToken) continue;
    const text = event.message.text;
    if (!shouldAnswer(event.message)) continue;
    try {
      const userText = removeBotMentions(text, event.message);
      const translationRequest = isTranslationRequest(userText);
      const answer = await askGroq(
        translationRequest ? removeTranslationTrigger(userText) : userText,
        translationRequest,
      );
      await replyToLine(event.replyToken, answer);
    } catch (error) {
      console.error(error);
      await replyToLine(
        event.replyToken,
        "啟動中! 稍等我開機10秒",
      ).catch(console.error);
    }
  }
}

const server = http.createServer((request, response) => {
  if (request.method === "GET" && request.url === "/health") {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ ok: true }));
    return;
  }
  if (request.method !== "POST" || request.url !== "/webhook") {
    response.writeHead(404);
    response.end("Not found");
    return;
  }

  const chunks = [];
  request.on("data", (chunk) => chunks.push(chunk));
  request.on("end", async () => {
    const rawBody = Buffer.concat(chunks);
    if (!verifySignature(rawBody, request.headers["x-line-signature"])) {
      response.writeHead(401);
      response.end("Invalid signature");
      return;
    }
    response.writeHead(200);
    response.end("OK");
    try {
      await handleWebhook(JSON.parse(rawBody.toString("utf8")));
    } catch (error) {
      console.error(error);
    }
  });
});

try {
  requireConfig();
  server.listen(port, () => console.log(`LINE AI English teacher listening on port ${port}`));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
