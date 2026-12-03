// Self-roles menu: the message in #roles and the handler for its clicks.
const {
  ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle,
  EmbedBuilder, MessageFlags,
} = require('discord.js');
const { fancy } = require('./bot');

const YEARS = [
  { value: 'y1', emoji: '🥚', label: '1st Year' },
  { value: 'y2', emoji: '🐣', label: '2nd Year' },
  { value: 'y3', emoji: '🐥', label: '3rd Year' },
  { value: 'y4', emoji: '🦅', label: '4th Year' },
];
const yearRoleName = (y) => `${y.emoji} ${fancy(y.label)}`;
const MEMBER_ROLE = `💻 ${fancy('Software Engineer', 'bold')}`;
const REMINDERS_ROLE = `🔔 ${fancy('Reminders')}`;

const TITLE = '🎭 Pick your roles';

function menuMessage() {
  const embed = new EmbedBuilder()
    .setColor(0x9b59b6)
    .setTitle(TITLE)
    .setDescription([
      '**🎓 Year:** choose your year below. You also get the **💻 Software Engineer** role.',
      '**🔔 Reminders:** get pinged 1 day and 1 hour before homework and exam deadlines. Click again to turn it off.',
      '',
      'You can change these any time.',
    ].join('\n'));

  const year = new StringSelectMenuBuilder()
    .setCustomId('selfrole:year')
    .setPlaceholder('🎓 Choose your year')
    .addOptions(YEARS.map((y) => ({ label: y.label, value: y.value, emoji: y.emoji })));

  const remind = new ButtonBuilder()
    .setCustomId('selfrole:remind')
    .setLabel('Reminders on / off')
    .setEmoji('🔔')
    .setStyle(ButtonStyle.Primary);

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(year),
      new ActionRowBuilder().addComponents(remind),
    ],
  };
}

// Returns true if the interaction belonged to the self-roles menu.
async function handleSelfRole(interaction) {
  if (!interaction.customId?.startsWith('selfrole:')) return false;
  const { guild, member } = interaction;
  const byName = (name) => guild.roles.cache.find((r) => r.name === name);
  const reply = (content) => interaction.reply({ content, flags: MessageFlags.Ephemeral });

  if (interaction.customId === 'selfrole:year') {
    const picked = YEARS.find((y) => y.value === interaction.values[0]);
    const pickedRole = byName(yearRoleName(picked));
    if (!pickedRole) { await reply('❌ That role is missing. Ask an admin.'); return true; }

    const otherYears = YEARS.filter((y) => y !== picked).map((y) => byName(yearRoleName(y))).filter(Boolean);
    await member.roles.remove(otherYears.filter((r) => member.roles.cache.has(r.id)));
    const memberRole = byName(MEMBER_ROLE);
    await member.roles.add([pickedRole, memberRole].filter(Boolean));
    await reply(`✅ You are now **${picked.label}**.`);
    return true;
  }

  if (interaction.customId === 'selfrole:remind') {
    const role = byName(REMINDERS_ROLE);
    if (!role) { await reply('❌ The Reminders role is missing. Ask an admin.'); return true; }
    if (member.roles.cache.has(role.id)) {
      await member.roles.remove(role);
      await reply('🔕 Reminders **off**. You will not be pinged for deadlines.');
    } else {
      await member.roles.add(role);
      await reply('🔔 Reminders **on**. You will be pinged before deadlines.');
    }
    return true;
  }
  return false;
}

module.exports = { menuMessage, handleSelfRole, TITLE };
