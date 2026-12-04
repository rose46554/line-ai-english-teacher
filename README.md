# LINE AI 英文老師

這是一個「被標註或輸入指令才回覆」的 LINE 群組英文聊天潤飾助手。它使用 LINE Messaging API 接收訊息，再使用 OpenAI Responses API 提供英文修正與更自然的說法。

## 使用方式

在群組中輸入：

```text
@AI老師 I go to restaurant yesterday.
```

或：

```text
/eng What did you do last weekend?
```

AI 只會針對輸入的句子給修正版、自然說法與簡短原因，不會出題或追問。

## 設定

1. 安裝 Node.js 20 或更新版本。
2. 複製 `.env.example` 成 `.env`，填入 LINE channel secret、channel access token 與 OpenAI API key。
3. 啟動：`npm start`
4. 將公開 HTTPS 網址的 `/webhook` 填到 LINE Developers Console 的 Webhook URL，並啟用 webhook。
5. 在 Messaging API 設定中啟用 **Allow bot to join group chats**，把 LINE Official Account 邀請進群組。

本範例刻意只在訊息含有 `AI老師`、`英文老師`、`/eng` 或 `/english` 時回覆，避免讀取與回覆所有群組閒聊。

## 部署提醒

伺服器必須能從網際網路以 HTTPS 存取。使用 Render 時，建立 Web Service，Build Command 設為 `npm install`、Start Command 設為 `npm start`，再在 Environment Variables 填入 `.env.example` 裡的三個金鑰。部署完成後，把 Render 網址加上 `/webhook` 填回 LINE Developers。不要把 `.env` 或 API 金鑰提交到 Git。
