// Posts (or updates) the welcome and rules messages.
// Safe to re-run: if the bot already posted a message with the same title, it is edited in place.
const { EmbedBuilder } = require('discord.js');
const { runWithGuild, findChannel } = require('./lib/bot');
const { menuMessage } = require('./lib/self-roles');

function rulesEmbed() {
  return new EmbedBuilder()
    .setColor(0xe74c3c)
    .setTitle('📜 Server Rules')
    .setDescription([
      '**1. Be respectful.** No harassment, hate speech, insults or discrimination.',
      '**2. Academic integrity.** Help each other understand. Do not share full solutions for others to copy. Follow UKH\'s academic honesty policy.',
      '**3. Use the right channel.** Homework goes in the HOMEWORK channels, code questions in code-help, off-topic in general.',
      '**4. Name homework uploads clearly.** Use `[Course] Title – Due date`, e.g. `[OOP] Lab 3 – Dec 10`.',
      '**5. No spam.** No flooding, unwanted self-promotion or mass pings. Ping **Reminders** only for real deadlines.',
      '**6. Keep it safe for work.** No NSFW, gore or shocking content.',
      '**7. No leaked exams or pirated material.**',
      '**8. Protect privacy.** Do not share anyone\'s personal info, grades or student ID.',
      '**9. Admins and moderators have the final say.** Report problems to them by DM.',
    ].join('\n\n'))
    .setFooter({ text: 'Breaking the rules: warning → timeout → kick.' });
}

function welcomeEmbed(guild) {
  const m = (name) => findChannel(guild, name)?.toString() ?? `#${name}`;
  return new EmbedBuilder()
    .setColor(0x3498db)
    .setTitle('👋 Welcome to UKH Software Engineering')
    .setDescription('A place for our class to share homework, keep track of deadlines, help each other with code and hang out.')
    .addFields(
      { name: '🚀 Getting started', value: `1. Read ${m('rules')}\n2. Pick your year and turn on **Reminders** in ${m('roles')}\n3. Say hi in ${m('general')}` },
      { name: '📚 Homework', value: `New tasks: ${m('assignments')}\nUpload work: ${m('homework-uploads')}\nGet help: ${m('homework-help')}\nNotes and slides: ${m('resources')}` },
      { name: '⏰ Deadlines', value: `Use \`/deadline add\` to save a deadline. The bot posts it in ${m('deadlines')} and pings **Reminders** 1 day and 1 hour before.\n\`/deadline list\` shows everything coming up.` },
      { name: '🔊 Voice', value: 'Join **Study Room** to study together, **Group Project** for team work, **Chill Lounge** or **Gaming** to relax.' },
    );
}

// payload: { embeds, components? }. Matched by the first embed's title.
async function upsert(channel, payload, { pin = false } = {}) {
  const title = payload.embeds[0].data.title;
  if (!channel) throw new Error(`Channel for "${title}" not found. Run npm run setup first.`);
  const recent = await channel.messages.fetch({ limit: 50 });
  const mine = recent.find(
    (msg) => msg.author.id === channel.client.user.id && msg.embeds[0]?.title === title,
  );
  const msg = mine ? await mine.edit(payload) : await channel.send(payload);
  console.log(`${mine ? 'updated' : 'posted '} ${title} in ${channel.name}`);
  if (pin && !msg.pinned) await msg.pin();
}

runWithGuild(async (guild) => {
  await upsert(findChannel(guild, 'rules'), { embeds: [rulesEmbed()] }, { pin: true });
  await upsert(findChannel(guild, 'welcome'), { embeds: [welcomeEmbed(guild)] }, { pin: true });
  await upsert(findChannel(guild, 'roles'), menuMessage());
  console.log('Done.');
});
