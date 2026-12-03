// Deadline reminder bot. Keep it running: npm start
//   /deadline add     save a deadline, post it in #deadlines
//   /deadline list    show upcoming deadlines
//   /deadline remove  delete one by its #id
// Pings the Reminders role 1 day before, 1 hour before, and when it is due.
// Every Sunday at 09:00 it posts a summary of the week.
require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const {
  Client, GatewayIntentBits, Events, EmbedBuilder, MessageFlags,
  SlashCommandBuilder, PermissionFlagsBits,
} = require('discord.js');
const { fancy, findChannel } = require('./lib/bot');
const { handleSelfRole } = require('./lib/self-roles');
const { COMMANDS: ADMIN_COMMANDS, handleAdminCommand } = require('./lib/admin-commands');
const security = require('./lib/security');

const { DISCORD_TOKEN, GUILD_ID } = process.env;
if (!DISCORD_TOKEN || !GUILD_ID) {
  console.error('Missing DISCORD_TOKEN or GUILD_ID in .env');
  process.exit(1);
}
if (!/^\d{17,20}$/.test(security.ADMIN_ID)) {
  console.error('Missing or invalid ADMIN_ID in .env (your Discord user ID).');
  process.exit(1);
}

// Erbil time (UTC+3, no daylight saving). Change in .env with UTC_OFFSET_HOURS if needed.
const OFFSET_MS = Number(process.env.UTC_OFFSET_HOURS ?? 3) * 3600_000;
const HOUR = 3600_000;
const DAY = 24 * HOUR;
const STAGES = [
  { key: 'day', before: DAY, label: '⏳ Due in 1 day' },
  { key: 'hour', before: HOUR, label: '⚠️ Due in 1 hour' },
  { key: 'due', before: 0, label: '🔴 Due now' },
];

// ---------- Storage ----------
const DATA_FILE = path.join(__dirname, 'data', 'deadlines.json');

function load() {
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch {
    return { nextId: 1, lastSummary: null, deadlines: [] };
  }
}

function save() {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const tmp = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2));
  fs.renameSync(tmp, DATA_FILE); // atomic, so a crash never leaves a half-written file
}

const store = load();

// ---------- Time helpers ----------
// "2026-12-10" + "18:00" in Erbil time -> UTC milliseconds
function parseDue(date, time = '23:59') {
  const d = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(date.trim());
  const t = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!d || !t) return null;
  const [y, mo, da, h, mi] = [d[1], d[2], d[3], t[1], t[2]].map(Number);
  if (mo < 1 || mo > 12 || da < 1 || da > 31 || h > 23 || mi > 59) return null;
  const ms = Date.UTC(y, mo - 1, da, h, mi) - OFFSET_MS;
  return new Date(ms + OFFSET_MS).getUTCDate() === da ? ms : null; // rejects Feb 31 etc.
}

const ts = (ms, style = 'F') => `<t:${Math.floor(ms / 1000)}:${style}>`; // shown in each reader's own time zone
const localNow = () => new Date(Date.now() + OFFSET_MS); // read with getUTC* methods

// ---------- Discord ----------
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers, // join guard (privileged: enable in the Developer Portal)
    GatewayIntentBits.GuildModeration, // audit log events for anti-nuke
    GatewayIntentBits.GuildMessages, // flood guard (message content is NOT read)
  ],
});
let guild;

const command = new SlashCommandBuilder()
  .setName('deadline')
  .setDescription('Homework and exam deadlines')
  .addSubcommand((s) => s.setName('add').setDescription('Save a deadline and get reminded')
    .addStringOption((o) => o.setName('course').setDescription('e.g. Algorithms').setRequired(true).setMaxLength(50))
    .addStringOption((o) => o.setName('title').setDescription('e.g. HW3 or Midterm').setRequired(true).setMaxLength(100))
    .addStringOption((o) => o.setName('date').setDescription('YYYY-MM-DD, e.g. 2026-12-10').setRequired(true))
    .addStringOption((o) => o.setName('time').setDescription('HH:MM in 24h Erbil time, default 23:59'))
    .addStringOption((o) => o.setName('note').setDescription('Extra info or a link').setMaxLength(300)))
  .addSubcommand((s) => s.setName('list').setDescription('Show upcoming deadlines'))
  .addSubcommand((s) => s.setName('remove').setDescription('Delete a deadline')
    .addIntegerOption((o) => o.setName('id').setDescription('The #id from /deadline list').setRequired(true)));

const remindersRole = () => guild.roles.cache.find((r) => r.name === `🔔 ${fancy('Reminders')}`);
const deadlinesChannel = () => findChannel(guild, 'deadlines');

function deadlineLine(d) {
  return `**#${d.id} · [${d.course}] ${d.title}**\n${ts(d.due)} (${ts(d.due, 'R')})${d.note ? `\n${d.note}` : ''}`;
}

async function post(content, embed) {
  const channel = deadlinesChannel();
  if (!channel) return console.error('Channel #deadlines not found. Run npm run setup.');
  const role = remindersRole();
  await channel.send({
    content: role && content ? `${role} ${content}` : content || undefined,
    embeds: embed ? [embed] : [],
    allowedMentions: { roles: role ? [role.id] : [] },
  });
}

async function handle(interaction) {
  const sub = interaction.options.getSubcommand();
  const reply = (content) => interaction.reply({ content, flags: MessageFlags.Ephemeral });

  if (sub === 'add') {
    const course = interaction.options.getString('course').trim();
    const title = interaction.options.getString('title').trim();
    const note = interaction.options.getString('note')?.trim();
    const due = parseDue(interaction.options.getString('date'), interaction.options.getString('time') ?? undefined);
    if (due === null) return reply('❌ Invalid date or time. Use `2026-12-10` and `18:00`.');
    if (due <= Date.now()) return reply('❌ That time is already in the past.');

    const d = { id: store.nextId++, course, title, note, due, createdBy: interaction.user.id, sent: {} };
    // Don't send reminders whose time has already passed (e.g. a deadline added 30 minutes before).
    for (const s of STAGES) if (s.before && Date.now() >= due - s.before) d.sent[s.key] = true;
    store.deadlines.push(d);
    save();

    await post('New deadline added', new EmbedBuilder()
      .setColor(0x3498db)
      .setTitle(`📝 [${course}] ${title}`)
      .setDescription(`Due ${ts(due)} (${ts(due, 'R')})${note ? `\n\n${note}` : ''}`)
      .setFooter({ text: `#${d.id} · added by ${interaction.user.displayName}` }));
    return reply(`✅ Saved as **#${d.id}**. I'll remind ${remindersRole() ?? '@Reminders'} 1 day and 1 hour before.`);
  }

  if (sub === 'list') {
    const upcoming = store.deadlines.filter((d) => d.due > Date.now()).sort((a, b) => a.due - b.due);
    if (!upcoming.length) return reply('🎉 No upcoming deadlines.');
    return interaction.reply({
      embeds: [new EmbedBuilder().setColor(0xf1c40f).setTitle('⏰ Upcoming deadlines')
        .setDescription(upcoming.slice(0, 20).map(deadlineLine).join('\n\n'))],
      flags: MessageFlags.Ephemeral,
    });
  }

  if (sub === 'remove') {
    const id = interaction.options.getInteger('id');
    const d = store.deadlines.find((x) => x.id === id);
    if (!d) return reply(`❌ No deadline #${id}.`);
    const canManage = interaction.memberPermissions.has(PermissionFlagsBits.ManageMessages);
    if (d.createdBy !== interaction.user.id && !canManage) {
      return reply('❌ Only the person who added it, or a moderator, can remove it.');
    }
    store.deadlines = store.deadlines.filter((x) => x.id !== id);
    save();
    return reply(`🗑️ Removed #${id} [${d.course}] ${d.title}.`);
  }
}

// ---------- Scheduler (runs every 30 seconds) ----------
async function tick() {
  const now = Date.now();
  let changed = false;

  for (const d of store.deadlines) {
    for (const s of STAGES) {
      if (d.sent[s.key] || now < d.due - s.before) continue;
      d.sent[s.key] = true;
      changed = true;
      // If the PC was off and we are very late, skip the ping instead of spamming old reminders.
      const tooLate = s.key === 'due' ? now > d.due + HOUR : now >= d.due;
      if (!tooLate) await post(`${s.label}: **[${d.course}] ${d.title}** ${ts(d.due, 'R')}`);
    }
  }

  // Forget deadlines that ended more than 30 days ago.
  const before = store.deadlines.length;
  store.deadlines = store.deadlines.filter((d) => d.due > now - 30 * DAY);
  if (store.deadlines.length !== before) changed = true;

  // Weekly summary: Sunday 09:00–12:00 Erbil time, once per Sunday.
  const local = localNow();
  const today = local.toISOString().slice(0, 10);
  if (local.getUTCDay() === 0 && local.getUTCHours() >= 9 && local.getUTCHours() < 12 && store.lastSummary !== today) {
    store.lastSummary = today;
    changed = true;
    const week = store.deadlines.filter((d) => d.due > now && d.due <= now + 7 * DAY).sort((a, b) => a.due - b.due);
    await post('Here is your week 📅', new EmbedBuilder().setColor(0x9b59b6)
      .setTitle('📅 This week\'s deadlines')
      .setDescription(week.length ? week.map(deadlineLine).join('\n\n') : '🎉 Nothing due this week!'));
  }

  if (changed) save();
}

// The bot only serves this one server. If anyone adds it elsewhere, it leaves.
async function leaveIfForeign(g) {
  if (g.id === GUILD_ID) return;
  console.log(`Leaving foreign server ${g.name} (${g.id})`);
  await g.leave().catch(() => {});
}

client.once(Events.ClientReady, async () => {
  for (const g of client.guilds.cache.values()) await leaveIfForeign(g);
  guild = await client.guilds.fetch(GUILD_ID);
  await guild.channels.fetch();
  await guild.roles.fetch();
  await guild.members.fetch();
  // Guild commands show up instantly. Global commands are cleared so the bot can't be used in DMs.
  await client.application.commands.set([]);
  await guild.commands.set([command.toJSON(), ...ADMIN_COMMANDS.map((c) => c.toJSON())]);
  console.log(`Logged in as ${client.user.tag}. /deadline is ready in ${guild.name}.`);
  console.log(`Security guards on. Owner-only commands locked to user ${security.ADMIN_ID}.`);

  const run = () => tick().catch((err) => console.error('Reminder check failed:', err.message));
  run();
  setInterval(run, 30_000);
});

client.on(Events.GuildCreate, leaveIfForeign);

const guard = (name, fn) => async (...args) => {
  try { await fn(...args); } catch (err) { console.error(`${name} failed:`, err.message); }
};
client.on(Events.GuildAuditLogEntryCreate, guard('anti-nuke', (entry, g) => g.id === GUILD_ID && security.onAuditEntry(entry, g)));
client.on(Events.GuildMemberAdd, guard('join guard', (m) => m.guild.id === GUILD_ID && security.onMemberJoin(m)));
client.on(Events.MessageCreate, guard('flood guard', (msg) => msg.guildId === GUILD_ID && security.onMessage(msg)));

client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.guildId !== GUILD_ID) return; // ignore DMs and other servers
  try {
    if (interaction.isChatInputCommand() && await handleAdminCommand(interaction)) return;
    if (interaction.isButton() || interaction.isStringSelectMenu()) {
      await handleSelfRole(interaction); // menu in #roles
      return;
    }
    if (!interaction.isChatInputCommand() || interaction.commandName !== 'deadline') return;
    await handle(interaction);
  } catch (err) {
    console.error('Command failed:', err);
    const msg = { content: '❌ Something went wrong.', flags: MessageFlags.Ephemeral };
    if (interaction.replied || interaction.deferred) await interaction.followUp(msg).catch(() => {});
    else await interaction.reply(msg).catch(() => {});
  }
});

client.login(DISCORD_TOKEN).catch((err) => {
  console.error('Login failed:', err.message);
  process.exit(1);
});
