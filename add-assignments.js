// Posts each assignment from assignments.json as a card in #assignments
// and saves it as a deadline so the reminder bot pings 1 day / 1 hour before.
// Safe to re-run: assignments already saved (same course + title) are skipped.
// Stop the reminder bot before running this, then start it again.
//   --no-post   only save the deadlines, don't post the cards (e.g. when moving to a new server)
const fs = require('node:fs');
const path = require('node:path');
const { EmbedBuilder } = require('discord.js');
const { runWithGuild, fancy, findChannel } = require('./lib/bot');

const OFFSET_MS = Number(process.env.UTC_OFFSET_HOURS ?? 3) * 3600_000; // Erbil time
const DATA_FILE = path.join(__dirname, 'data', 'deadlines.json');
const noPost = process.argv.includes('--no-post');
const ts = (ms, s = 'F') => `<t:${Math.floor(ms / 1000)}:${s}>`;

function parseDue(date, time = '23:59') {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  return Date.UTC(y, mo - 1, d, h, mi) - OFFSET_MS;
}

runWithGuild(async (guild) => {
  const list = JSON.parse(fs.readFileSync(path.join(__dirname, 'assignments.json'), 'utf8'));
  let store = { nextId: 1, lastSummary: null, deadlines: [] };
  try { store = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch {}

  const channel = findChannel(guild, 'assignments');
  if (!channel) throw new Error('#assignments not found. Run npm run setup first.');
  const role = guild.roles.cache.find((r) => r.name === `🔔 ${fancy('Reminders')}`);

  for (const a of list) {
    const key = (x) => `${x.course}|${x.title}`.toLowerCase();
    if (store.deadlines.some((d) => key(d) === key(a))) {
      console.log(`skip    [${a.course}] ${a.title}`);
      continue;
    }
    const due = parseDue(a.date, a.time);
    if (due <= Date.now()) {
      console.log(`skip    [${a.course}] ${a.title} (already past due)`);
      continue;
    }

    const d = { id: store.nextId++, course: a.course, title: a.title, note: null, due, createdBy: null, sent: {} };
    if (Date.now() >= due - 24 * 3600_000) d.sent.day = true;
    if (Date.now() >= due - 3600_000) d.sent.hour = true;

    const embed = new EmbedBuilder()
      .setColor(0xe91e63)
      .setAuthor({ name: `📘 ${a.course}` })
      .setTitle(`📝 ${a.title}`)
      .setDescription(a.details || null)
      .addFields({ name: '⏰ Due', value: `${ts(due)}\n${ts(due, 'R')}` })
      .setFooter({ text: `Deadline #${d.id} · reminders 1 day and 1 hour before` });
    if (a.submit?.length) {
      embed.addFields({ name: '📦 What to submit', value: a.submit.map((s, i) => `${i + 1}. ${s}`).join('\n') });
    }

    if (!noPost) {
      await channel.send({
        content: role ? `${role} new assignment!` : undefined,
        embeds: [embed],
        allowedMentions: { roles: role ? [role.id] : [] },
      });
    }
    store.deadlines.push(d);
    console.log(`${noPost ? 'saved  ' : 'posted '} #${d.id} [${a.course}] ${a.title}`);
  }

  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 2));
  console.log('Done.');
});
