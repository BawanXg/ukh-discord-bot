// Shared helpers: log in, hand the guild to a task, then disconnect.
require('dotenv').config();
const { Client, GatewayIntentBits, Events } = require('discord.js');

function runWithGuild(task) {
  const { DISCORD_TOKEN, GUILD_ID } = process.env;
  if (!DISCORD_TOKEN || !GUILD_ID) {
    console.error('Missing DISCORD_TOKEN or GUILD_ID in .env');
    process.exit(1);
  }

  const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers] });

  client.once(Events.ClientReady, async () => {
    try {
      const guild = await client.guilds.fetch(GUILD_ID);
      await guild.channels.fetch(); // full channel cache before checking anything
      await guild.roles.fetch();
      await task(guild);
      process.exitCode = 0;
    } catch (err) {
      console.error('Failed:', err.message);
      if (err.code === 50013) {
        console.error('Missing permissions. Give the bot the "Administrator" permission and move its role to the top.');
      }
      process.exitCode = 1;
    } finally {
      client.destroy();
    }
  });

  client.login(DISCORD_TOKEN).catch((err) => {
    console.error('Login failed:', err.message);
    process.exit(1);
  });
}

// Turn plain text into "cool font" Unicode letters.
// bold:  𝗛𝗼𝗺𝗲𝘄𝗼𝗿𝗸   sans: 𝗁𝗈𝗆𝖾𝗐𝗈𝗋𝗄
const FONTS = {
  bold: { upper: 0x1d5d4, lower: 0x1d5ee, digit: 0x1d7ec },
  sans: { upper: 0x1d5a0, lower: 0x1d5ba, digit: 0x1d7e2 },
};

function fancy(text, style = 'sans') {
  const f = FONTS[style];
  return [...text]
    .map((ch) => {
      const c = ch.codePointAt(0);
      if (c >= 65 && c <= 90) return String.fromCodePoint(f.upper + c - 65);
      if (c >= 97 && c <= 122) return String.fromCodePoint(f.lower + c - 97);
      if (c >= 48 && c <= 57) return String.fromCodePoint(f.digit + c - 48);
      return ch;
    })
    .join('');
}

// Find a channel created by setup-server.js by its plain name, e.g. 'rules'.
function findChannel(guild, plainName) {
  const target = fancy(plainName);
  return guild.channels.cache.find((c) => c.name.split('┃')[1] === target);
}

module.exports = { runWithGuild, fancy, findChannel };
