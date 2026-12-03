// Owner-only commands. Hidden from everyone without Administrator, and the bot
// also refuses anyone whose user ID is not ADMIN_ID, so even admins can't run them.
//   /brodare  = ban      /hasalera = kick     /sherakam = give (or take) a role
//   /bedangba = timeout  /lockdown = emergency lock   /security = status report
const {
  SlashCommandBuilder, InteractionContextType, MessageFlags, EmbedBuilder,
  GuildVerificationLevel, GuildExplicitContentFilter, GuildMFALevel,
} = require('discord.js');
const { ADMIN_ID, DANGEROUS, alert, state, setLockdown } = require('./security');

const MIN = 60_000;
const DURATIONS = [
  ['1 minute', MIN], ['5 minutes', 5 * MIN], ['10 minutes', 10 * MIN], ['1 hour', 60 * MIN],
  ['1 day', 1440 * MIN], ['1 week', 10080 * MIN], ['28 days (max)', 40320 * MIN], ['Remove timeout', 0],
];

const ownerOnly = (b) => b.setDefaultMemberPermissions(0).setContexts(InteractionContextType.Guild);
const userOpt = (o) => o.setName('user').setDescription('Who').setRequired(true);
const reasonOpt = (o) => o.setName('reason').setDescription('Why (saved in the audit log)').setMaxLength(400);

const COMMANDS = [
  ownerOnly(new SlashCommandBuilder().setName('brodare').setDescription('Ban a user (owner only)'))
    .addUserOption(userOpt).addStringOption(reasonOpt)
    .addIntegerOption((o) => o.setName('delete_messages').setDescription('Also delete their recent messages')
      .addChoices({ name: 'Don\'t delete', value: 0 }, { name: 'Last 24 hours', value: 1 }, { name: 'Last 7 days', value: 7 })),
  ownerOnly(new SlashCommandBuilder().setName('hasalera').setDescription('Kick a member (owner only)'))
    .addUserOption(userOpt).addStringOption(reasonOpt),
  ownerOnly(new SlashCommandBuilder().setName('sherakam').setDescription('Give or take a role (owner only)'))
    .addUserOption(userOpt)
    .addRoleOption((o) => o.setName('role').setDescription('Which role').setRequired(true))
    .addBooleanOption((o) => o.setName('remove').setDescription('True = take the role away instead')),
  ownerOnly(new SlashCommandBuilder().setName('bedangba').setDescription('Timeout a member (owner only)'))
    .addUserOption(userOpt)
    .addIntegerOption((o) => o.setName('duration').setDescription('How long').setRequired(true)
      .addChoices(...DURATIONS.map(([name, value]) => ({ name, value }))))
    .addStringOption(reasonOpt),
  ownerOnly(new SlashCommandBuilder().setName('lockdown').setDescription('Emergency lock: nobody can post, join or invite (owner only)'))
    .addStringOption((o) => o.setName('state').setDescription('On or off').setRequired(true)
      .addChoices({ name: 'On', value: 'on' }, { name: 'Off', value: 'off' })),
  ownerOnly(new SlashCommandBuilder().setName('security').setDescription('Show the server security status (owner only)')),
];
const NAMES = new Set(COMMANDS.map((c) => c.name));

async function handleAdminCommand(interaction) {
  if (!NAMES.has(interaction.commandName)) return false;
  const reply = (content) => interaction.reply({ content, flags: MessageFlags.Ephemeral });
  const { guild, user } = interaction;

  if (!ADMIN_ID || user.id !== ADMIN_ID) {
    await reply('⛔ You are not allowed to use this command.');
    await alert(guild, '⛔ Blocked command attempt', `${user} (${user.tag}) tried \`/${interaction.commandName}\`.`, 0xf39c12);
    return true;
  }

  const opts = interaction.options;
  const reason = `${opts.getString('reason') || 'No reason given'} (by ${user.tag})`;
  const targetUser = opts.getUser('user');
  const member = targetUser && await guild.members.fetch(targetUser.id).catch(() => null);

  // Never act on yourself, the owner or the bot.
  if (targetUser && [user.id, guild.ownerId, interaction.client.user.id].includes(targetUser.id)) {
    await reply('❌ You can\'t use this on yourself, the owner or the bot.');
    return true;
  }
  const log = (title, text) => alert(guild, title, `${text}\n**Reason:** ${reason}`, 0x3498db);

  switch (interaction.commandName) {
    case 'brodare': {
      if (member && !member.bannable) { await reply('❌ I can\'t ban them (their role is higher than mine).'); break; }
      const days = opts.getInteger('delete_messages') ?? 0;
      await guild.bans.create(targetUser.id, { reason, deleteMessageSeconds: days * 86400 });
      await reply(`🔨 Banned **${targetUser.tag}**.`);
      await log('🔨 Banned', `${targetUser} (${targetUser.tag})`);
      break;
    }
    case 'hasalera': {
      if (!member) { await reply('❌ They are not in the server.'); break; }
      if (!member.kickable) { await reply('❌ I can\'t kick them (their role is higher than mine).'); break; }
      await member.kick(reason);
      await reply(`👢 Kicked **${targetUser.tag}**.`);
      await log('👢 Kicked', `${targetUser} (${targetUser.tag})`);
      break;
    }
    case 'sherakam': {
      const role = opts.getRole('role');
      const remove = opts.getBoolean('remove') ?? false;
      if (!member) { await reply('❌ They are not in the server.'); break; }
      if (role.id === guild.id || role.managed) { await reply('❌ That role can\'t be given by hand.'); break; }
      if (!role.editable) { await reply('❌ That role is higher than mine, so I can\'t manage it.'); break; }
      if (remove) await member.roles.remove(role, reason); else await member.roles.add(role, reason);
      const warn = !remove && (role.permissions.bitfield & DANGEROUS) ? '\n⚠️ This role has powerful permissions.' : '';
      await reply(`${remove ? '➖ Removed' : '➕ Gave'} ${role} ${remove ? 'from' : 'to'} **${targetUser.tag}**.${warn}`);
      await log(remove ? '➖ Role removed' : '➕ Role given', `${role} ${remove ? 'from' : 'to'} ${targetUser}`);
      break;
    }
    case 'bedangba': {
      const ms = opts.getInteger('duration');
      if (!member) { await reply('❌ They are not in the server.'); break; }
      if (!member.moderatable) { await reply('❌ I can\'t time them out (they are an admin or above me).'); break; }
      await member.timeout(ms || null, reason);
      const label = DURATIONS.find(([, v]) => v === ms)[0];
      await reply(ms ? `🔇 Timed out **${targetUser.tag}** for ${label}.` : `🔊 Removed the timeout from **${targetUser.tag}**.`);
      await log(ms ? `🔇 Timeout (${label})` : '🔊 Timeout removed', `${targetUser}`);
      break;
    }
    case 'lockdown': {
      const on = opts.getString('state') === 'on';
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const changed = await setLockdown(guild, on, `Manual, by ${user.tag}`);
      await interaction.editReply(changed ? (on ? '🔒 Lockdown is ON.' : '🔓 Lockdown is OFF.') : `Lockdown was already ${on ? 'on' : 'off'}.`);
      break;
    }
    case 'security': {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      await interaction.editReply({ embeds: [await statusEmbed(guild)] });
      break;
    }
    default:
  }
  return true;
}

async function statusEmbed(guild) {
  await guild.fetch();
  const powerful = guild.roles.cache.filter((r) => r.permissions.bitfield & DANGEROUS)
    .sort((a, b) => b.position - a.position).map((r) => r.name);
  const webhooks = await guild.fetchWebhooks().catch(() => null);
  const members = await guild.members.fetch();
  const bots = members.filter((m) => m.user.bot).map((m) => m.user.tag);
  const ok = (good) => (good ? '✅' : '⚠️');
  return new EmbedBuilder().setColor(state.lockdown ? 0xe74c3c : 0x2ecc71).setTitle('🛡️ Security status')
    .addFields(
      { name: 'Lockdown', value: state.lockdown ? `🔒 ON since <t:${Math.floor(state.lockdown.since / 1000)}:R>\n${state.lockdown.reason}` : '🔓 Off', inline: true },
      { name: 'Verification', value: `${ok(guild.verificationLevel >= GuildVerificationLevel.High)} ${GuildVerificationLevel[guild.verificationLevel]}`, inline: true },
      { name: 'Content filter', value: `${ok(guild.explicitContentFilter === GuildExplicitContentFilter.AllMembers)} ${GuildExplicitContentFilter[guild.explicitContentFilter]}`, inline: true },
      { name: '2FA for moderators', value: `${ok(guild.mfaLevel === GuildMFALevel.Elevated)} ${guild.mfaLevel === GuildMFALevel.Elevated ? 'Required' : 'Not required'}`, inline: true },
      { name: 'Webhooks', value: `${ok(!webhooks?.size)} ${webhooks?.size ?? '?'}`, inline: true },
      { name: 'Members', value: String(members.size), inline: true },
      { name: 'Bots', value: bots.join('\n') || 'none' },
      { name: 'Roles with powerful permissions', value: powerful.join('\n') || 'none' },
    )
    .setTimestamp();
}

module.exports = { COMMANDS, handleAdminCommand };
