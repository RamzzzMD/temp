require("dotenv").config();
const TelegramBot = require("node-telegram-bot-api");
const axios = require("axios");
const crypto = require("crypto");

if (!process.env.BOT_TOKEN) {
  console.error("BOT_TOKEN belum diisi di file .env");
  process.exit(1);
}

const bot = new TelegramBot(process.env.BOT_TOKEN, { polling: true });

const API = "generator.email";
const sessions = new Map();

function randomText(len = 10) {
  return crypto.randomBytes(len).toString("hex").slice(0, len);
}

function mainKeyboard() {
  return {
    reply_markup: {
      keyboard: [
        [{ text: "📧 Buat Email" }, { text: "📬 Email Saya" }],
        [{ text: "📥 Cek Inbox" }, { text: "🔄 Refresh Inbox" }],
        [{ text: "🗑️ Hapus Sesi" }, { text: "ℹ️ Bantuan" }]
      ],
      resize_keyboard: true,
      one_time_keyboard: false
    }
  };
}

function inlineMainMenu() {
  return {
    reply_markup: {
      inline_keyboard: [
        [
          { text: "📧 Buat Email", callback_data: "NEW_MAIL" },
          { text: "📥 Cek Inbox", callback_data: "INBOX" }
        ],
        [
          { text: "📬 Email Saya", callback_data: "MY_MAIL" },
          { text: "🗑️ Hapus Sesi", callback_data: "DELETE_SESSION" }
        ]
      ]
    }
  };
}

async function getDomain() {
  const { data } = await axios.get(`${API}/domains`);
  const domains = data["hydra:member"] || [];

  if (!domains.length) {
    throw new Error("Domain tempmail tidak tersedia.");
  }

  return domains[0].domain;
}

async function createMail() {
  const domain = await getDomain();

  const address = `${randomText(12)}@${domain}`;
  const password = randomText(18);

  const accountRes = await axios.post(`${API}/accounts`, {
    address,
    password
  });

  const tokenRes = await axios.post(`${API}/token`, {
    address,
    password
  });

  return {
    id: accountRes.data.id,
    address,
    password,
    token: tokenRes.data.token
  };
}

async function getInbox(token) {
  const { data } = await axios.get(`${API}/messages`, {
    headers: {
      Authorization: `Bearer ${token}`
    }
  });

  return data["hydra:member"] || [];
}

async function readMessage(token, id) {
  const { data } = await axios.get(`${API}/messages/${id}`, {
    headers: {
      Authorization: `Bearer ${token}`
    }
  });

  return data;
}

async function sendStart(chatId) {
  const text = `
👋 Selamat datang di TempMail Bot

Gunakan tombol di bawah untuk membuat dan mengecek email sementara.

Menu:
📧 Buat Email
📬 Email Saya
📥 Cek Inbox
🔄 Refresh Inbox
🗑️ Hapus Sesi
`;

  await bot.sendMessage(chatId, text, mainKeyboard());
  await bot.sendMessage(chatId, "Pilih menu:", inlineMainMenu());
}

async function handleNewMail(chatId) {
  try {
    await bot.sendMessage(chatId, "⏳ Membuat tempmail baru...");

    const mail = await createMail();
    sessions.set(chatId, mail);

    await bot.sendMessage(
      chatId,
      `✅ TempMail berhasil dibuat!\n\n📧 Email:\n${mail.address}\n\nTekan tombol 📥 Cek Inbox untuk melihat pesan masuk.`,
      {
        reply_markup: {
          inline_keyboard: [
            [
              { text: "📥 Cek Inbox", callback_data: "INBOX" },
              { text: "📬 Email Saya", callback_data: "MY_MAIL" }
            ]
          ]
        }
      }
    );
  } catch (err) {
    await bot.sendMessage(chatId, `❌ Gagal membuat tempmail:\n${err.message}`);
  }
}

async function handleMyMail(chatId) {
  const session = sessions.get(chatId);

  if (!session) {
    return bot.sendMessage(chatId, "Kamu belum punya tempmail. Tekan tombol 📧 Buat Email dulu.");
  }

  return bot.sendMessage(
    chatId,
    `📬 Email aktif kamu:\n\n${session.address}`,
    {
      reply_markup: {
        inline_keyboard: [
          [
            { text: "📥 Cek Inbox", callback_data: "INBOX" },
            { text: "🗑️ Hapus Sesi", callback_data: "DELETE_SESSION" }
          ]
        ]
      }
    }
  );
}

async function handleInbox(chatId) {
  const session = sessions.get(chatId);

  if (!session) {
    return bot.sendMessage(chatId, "Kamu belum punya tempmail. Tekan tombol 📧 Buat Email dulu.");
  }

  try {
    const messages = await getInbox(session.token);

    if (!messages.length) {
      return bot.sendMessage(
        chatId,
        "📭 Inbox masih kosong.",
        {
          reply_markup: {
            inline_keyboard: [
              [
                { text: "🔄 Refresh Inbox", callback_data: "INBOX" },
                { text: "📬 Email Saya", callback_data: "MY_MAIL" }
              ]
            ]
          }
        }
      );
    }

    let text = `📥 Inbox untuk:\n${session.address}\n\n`;

    const buttons = messages.slice(0, 10).map((mail, index) => {
      const from = mail.from?.address || "-";
      const subject = mail.subject || "Tanpa Subject";

      text += `${index + 1}. From: ${from}\nSubject: ${subject}\nID: ${mail.id}\n\n`;

      return [
        {
          text: `📩 Baca ${index + 1}`,
          callback_data: `READ:${mail.id}`
        }
      ];
    });

    buttons.push([
      { text: "🔄 Refresh Inbox", callback_data: "INBOX" },
      { text: "🗑️ Hapus Sesi", callback_data: "DELETE_SESSION" }
    ]);

    await bot.sendMessage(chatId, text, {
      reply_markup: {
        inline_keyboard: buttons
      }
    });
  } catch (err) {
    await bot.sendMessage(chatId, `❌ Gagal mengambil inbox:\n${err.message}`);
  }
}

async function handleReadMail(chatId, id) {
  const session = sessions.get(chatId);

  if (!session) {
    return bot.sendMessage(chatId, "Kamu belum punya tempmail. Tekan tombol 📧 Buat Email dulu.");
  }

  try {
    const mail = await readMessage(session.token, id);

    const from = mail.from?.address || "-";
    const subject = mail.subject || "-";
    const body = mail.text || mail.intro || "Tidak ada isi teks.";

    const text = `
📩 Detail Email

From: ${from}
Subject: ${subject}

${body}
`;

    await bot.sendMessage(chatId, text.slice(0, 4000), {
      reply_markup: {
        inline_keyboard: [
          [
            { text: "📥 Kembali ke Inbox", callback_data: "INBOX" },
            { text: "🔄 Refresh", callback_data: "INBOX" }
          ]
        ]
      }
    });
  } catch (err) {
    await bot.sendMessage(chatId, `❌ Gagal membaca email:\n${err.message}`);
  }
}

async function handleDeleteSession(chatId) {
  sessions.delete(chatId);

  await bot.sendMessage(
    chatId,
    "🗑️ Sesi tempmail berhasil dihapus dari bot.",
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: "📧 Buat Email Baru", callback_data: "NEW_MAIL" }]
        ]
      }
    }
  );
}

async function handleHelp(chatId) {
  const text = `
ℹ️ Bantuan TempMail Bot

Tombol yang tersedia:

📧 Buat Email
Membuat email sementara baru.

📬 Email Saya
Menampilkan email yang sedang aktif.

📥 Cek Inbox
Melihat pesan masuk.

🔄 Refresh Inbox
Memuat ulang inbox.

🗑️ Hapus Sesi
Menghapus email aktif dari sesi bot.
`;

  await bot.sendMessage(chatId, text, inlineMainMenu());
}

bot.on("message", async (msg) => {
  const chatId = msg.chat.id;
  const text = msg.text?.trim();

  if (!text) return;

  if (text === "/start" || text === "ℹ️ Bantuan") {
    return sendStart(chatId);
  }

  if (text === "/newmail" || text === "📧 Buat Email") {
    return handleNewMail(chatId);
  }

  if (text === "/mymail" || text === "📬 Email Saya") {
    return handleMyMail(chatId);
  }

  if (text === "/inbox" || text === "📥 Cek Inbox" || text === "🔄 Refresh Inbox") {
    return handleInbox(chatId);
  }

  if (text === "/delete" || text === "🗑️ Hapus Sesi") {
    return handleDeleteSession(chatId);
  }

  if (text.startsWith("/read ")) {
    const id = text.replace("/read ", "").trim();
    return handleReadMail(chatId, id);
  }

  return bot.sendMessage(
    chatId,
    "Pilih menu dari tombol di bawah.",
    mainKeyboard()
  );
});

bot.on("callback_query", async (query) => {
  const chatId = query.message.chat.id;
  const data = query.data;

  try {
    await bot.answerCallbackQuery(query.id);

    if (data === "NEW_MAIL") {
      return handleNewMail(chatId);
    }

    if (data === "MY_MAIL") {
      return handleMyMail(chatId);
    }

    if (data === "INBOX") {
      return handleInbox(chatId);
    }

    if (data === "DELETE_SESSION") {
      return handleDeleteSession(chatId);
    }

    if (data.startsWith("READ:")) {
      const id = data.replace("READ:", "");
      return handleReadMail(chatId, id);
    }
  } catch (err) {
    await bot.sendMessage(chatId, `❌ Terjadi error:\n${err.message}`);
  }
});

console.log("TempMail Telegram Bot with buttons running...");
