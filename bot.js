require("dotenv").config();
const TelegramBot = require("node-telegram-bot-api");

const BOT_TOKEN = process.env.BOT_TOKEN;
const API_BASE = process.env.API_BASE || ""; // e.g. https://your-worker.workers.dev/bot

if (!BOT_TOKEN || !BOT_TOKEN.includes(":")) {
  console.error("FATAL: BOT_TOKEN is missing or invalid in .env");
  console.error("Get your token from @BotFather and set it in .env");
  process.exit(1);
}

const CHANNELS = [
  { id: parseInt(process.env.CHANNEL_MAINS), title: "Yuki Cloud Mains",   emoji: "star",  desc: "Announcements & updates" },
  { id: parseInt(process.env.CHANNEL_VOUCHES), title: "Yuki Cloud Combos",  emoji: "heart", desc: "Combos & wordlists", username: "yukicloudvouches" },
  { id: parseInt(process.env.CHANNEL_TOOLS), title: "Yuki Cloud Tools",    emoji: "wrench",desc: "Tools & resources" },
  { id: parseInt(process.env.CHANNEL_CHATS), title: "Yuki Cloud Chats",    emoji: "chat",  desc: "Community discussions" },
];

const EMOJI_MAP = {
  star: "⭐",
  heart: "❤️",
  wrench: "🔧",
  chat: "💬",
};

const botOptions = {
  polling: true,
  request: {
    timeout: 30000,
    agentOptions: {
      keepAlive: true,
      family: 4,
    },
  },
};

if (API_BASE) {
  botOptions.baseApiUrl = API_BASE;
  console.log("Using custom API base:", API_BASE);
}

const bot = new TelegramBot(BOT_TOKEN, botOptions);

const userCooldowns = new Map();
const COOLDOWN_MS = 35_000;

function buildChannelKeyboard() {
  return {
    inline_keyboard: CHANNELS.map((c) => [
      { text: `${EMOJI_MAP[c.emoji]}  ${c.title}`, callback_data: `join:${c.id}` },
    ]),
  };
}

async function generateInviteLink(chatId) {
  const expireDate = Math.floor(Date.now() / 1000) + 30;
  const result = await bot.createChatInviteLink(chatId, {
    expire_date: expireDate,
    member_limit: 1,
  });
  return result.invite_link;
}

bot.onText(/\/start/, (msg) => {
  const chatId = msg.chat.id;
  const name = msg.from.first_name ? `, ${msg.from.first_name}` : "";

  const text =
    `Welcome${name}!\n\n` +
    `*Yuki Cloud* — select a channel below to get your invite link.\n\n` +
    `⚠️ Each link is single-use and expires in 30 seconds. Use it immediately!`;

  bot.sendMessage(chatId, text, {
    parse_mode: "Markdown",
    reply_markup: buildChannelKeyboard(),
  });
});

bot.onText(/\/help/, (msg) => {
  bot.sendMessage(
    msg.chat.id,
    "*Commands:*\n\n" +
      "/start — Show channel selection\n" +
      "/channels — List all channels\n" +
      "/help — Show this help message",
    { parse_mode: "Markdown" }
  );
});

bot.onText(/\/channels/, (msg) => {
  const list = CHANNELS.map(
    (c) => `${EMOJI_MAP[c.emoji]} *${c.title}*\n   ${c.desc}${c.username ? `\n   @${c.username}` : ""}`
  ).join("\n\n");
  bot.sendMessage(msg.chat.id, `*Our Channels:*\n\n${list}`, {
    parse_mode: "Markdown",
    reply_markup: buildChannelKeyboard(),
  });
});

bot.on("callback_query", async (query) => {
  const data = query.data;
  const chatId = query.message.chat.id;
  const userId = query.from.id;
  const msgId = query.message.message_id;

  if (!data.startsWith("join:")) return;

  const channelId = parseInt(data.split(":")[1]);
  const channel = CHANNELS.find((c) => c.id === channelId);
  if (!channel) {
    bot.answerCallbackQuery(query.id, { text: "Channel not found" });
    return;
  }

  const lastUsed = userCooldowns.get(userId);
  if (lastUsed && Date.now() - lastUsed < COOLDOWN_MS) {
    const wait = Math.ceil((COOLDOWN_MS - (Date.now() - lastUsed)) / 1000);
    bot.answerCallbackQuery(query.id, {
      text: `Wait ${wait}s before requesting another link.`,
      show_alert: true,
    });
    return;
  }

  bot.answerCallbackQuery(query.id, {
    text: "Generating your invite link...",
  });

  try {
    const link = await generateInviteLink(channel.id);
    userCooldowns.set(userId, Date.now());

    const expireDate = Math.floor(Date.now() / 1000) + 30;

    const text =
      `${EMOJI_MAP[channel.emoji]} *${channel.title}*\n\n` +
      `Here is your invite link:\n\n` +
      `🔗 ${link}\n\n` +
      `⏱ Expires in *30 seconds* — single use only!\n` +
      `Tap the link to join now.`;

    bot.sendMessage(chatId, text, {
      parse_mode: "Markdown",
      reply_markup: {
        inline_keyboard: [
          [{ text: "Open Link", url: link }],
          [{ text: "Back to Channels", callback_data: "back" }],
        ],
      },
    });

    setTimeout(() => {
      bot.sendMessage(
        chatId,
        `⏰ Your invite link for *${channel.title}* has expired.\nGenerate a new one if you still need it.`,
        { parse_mode: "Markdown", reply_markup: buildChannelKeyboard() }
      ).catch(() => {});
    }, 31_000);
  } catch (err) {
    console.error("Invite error:", err.message);
    bot.sendMessage(
      chatId,
      `❌ Failed to generate invite for *${channel.title}*.\n\nMake sure the bot is an admin in that channel with "Invite Users" permission.`,
      { parse_mode: "Markdown", reply_markup: buildChannelKeyboard() }
    );
  }
});

bot.on("callback_query", (query) => {
  if (query.data === "back") {
    bot.editMessageText(
      "Select a channel to get your invite link:\n\n⚠️ Single-use · 30 second expiry",
      {
        chat_id: query.message.chat.id,
        message_id: query.message.message_id,
        parse_mode: "Markdown",
        reply_markup: buildChannelKeyboard(),
      }
    );
    bot.answerCallbackQuery(query.id);
  }
});

bot.on("polling_error", (err) => {
  const msg = err.message;
  if (msg.includes("ETIMEDOUT") || msg.includes("ECONNRESET") || msg.includes("EFATAL")) {
    console.error("Network error - will auto-retry...");
  } else {
    console.error("Polling error:", msg);
  }
});

console.log("Yuki Cloud bot is starting...");

bot.deleteWebHook({ drop_pending_updates: true }).then(() => {
  console.log("Bot is online and polling for updates.");
  console.log("Bot username: @yuki_cloud_joiner_bot");
}).catch((err) => {
  console.error("Webhook clear failed:", err.message);
  console.error("If this is a network error, your ISP may be blocking Telegram.");
  console.error("Set API_BASE in .env to a Cloudflare Worker proxy URL.");
});

function cleanup() {
  console.log("\nStopping bot...");
  try { bot.stopPolling(); } catch (e) {}
  process.exit(0);
}
process.on("SIGINT", cleanup);
process.on("SIGTERM", cleanup);
process.on("exit", () => {
  try { bot.stopPolling(); } catch (e) {}
});

process.on("unhandledRejection", (err) => {
  console.error("Unhandled error (ignored):", err.message);
});
