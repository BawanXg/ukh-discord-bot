const {
  SlashCommandBuilder,
  InteractionContextType,
  MessageFlags,
  EmbedBuilder,
  GuildVerificationLevel,
  GuildExplicitContentFilter,
  GuildMFALevel,
} = require('discord.js');
const { ADMIN_ID, DANGEROUS, alert, state, setLockdown } = require('./security');

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const TIMEOUT_CHOICES = [
  { name: '1 minute', value: MINUTE },
  { name: '5 minutes', value: 5 * MINUTE },
  { name: '10 minutes', value: 10 * MINUTE },
  { name: '1 hour', value: HOUR },
  { name: '1 day', value: DAY },
  { name: '1 week', value: 7 * DAY },
  { name: '28 days (max)', value: 28 * DAY },
  { name: 'Remove timeout', value: 0 },
];

const COLORS = { info: 0x3498db, warning: 0xf39c12, danger: 0xe74c3c, ok: 0x2ecc71 };

function ownerCommand(name, description) {
  return new SlashCommandBuilder()
    .setName(name)
    .setDescription(`${description} (owner only)`)
    .setDefaultMemberPermissions(0)
    .setContexts(InteractionContextType.Guild);
}

function addUserOption(option) {
  return option.setName('user').setDescription('Who').setRequired(true);
}

function addReasonOption(option) {
  return option.setName('reason').setDescription('Why (saved in the audit log)').setMaxLength(400);
}

const banCommand = ownerCommand('ban', 'Ban a user')
  .addUserOption(addUserOption)
  .addStringOption(addReasonOption)
  .addIntegerOption((option) => option
    .setName('delete_messages')
    .setDescription('Also delete their recent messages')
    .addChoices(
      { name: "Don't delete", value: 0 },
      { name: 'Last 24 hours', value: 1 },
      { name: 'Last 7 days', value: 7 },
    ));

const kickCommand = ownerCommand('kick', 'Kick a member')
  .addUserOption(addUserOption)
  .addStringOption(addReasonOption);

const roleCommand = ownerCommand('role', 'Give or take a role')
  .addUserOption(addUserOption)
  .addRoleOption((option) => option.setName('role').setDescription('Which role').setRequired(true))
  .addBooleanOption((option) => option.setName('remove').setDescription('True = take the role away instead'));

const timeoutCommand = ownerCommand('timeout', 'Timeout a member')
  .addUserOption(addUserOption)
  .addIntegerOption((option) => option
    .setName('duration')
    .setDescription('How long')
    .setRequired(true)
    .addChoices(...TIMEOUT_CHOICES))
  .addStringOption(addReasonOption);

const lockdownCommand = ownerCommand('lockdown', 'Emergency lock: nobody can post, join or invite')
  .addStringOption((option) => option
    .setName('state')
    .setDescription('On or off')
    .setRequired(true)
    .addChoices({ name: 'On', value: 'on' }, { name: 'Off', value: 'off' }));

const securityCommand = ownerCommand('security', 'Show the server security status');

const COMMANDS = [banCommand, kickCommand, roleCommand, timeoutCommand, lockdownCommand, securityCommand];
const COMMAND_NAMES = new Set(COMMANDS.map((command) => command.name));

async function handleAdminCommand(interaction) {
  if (!COMMAND_NAMES.has(interaction.commandName)) return false;

  const { guild, user, options } = interaction;
  const reply = (content) => interaction.reply({ content, flags: MessageFlags.Ephemeral });

  if (!ADMIN_ID || user.id !== ADMIN_ID) {
    await reply('⛔ You are not allowed to use this command.');
    await alert(
      guild,
      '⛔ Blocked command attempt',
      `${user} (${user.tag}) tried \`/${interaction.commandName}\`.`,
      COLORS.warning,
    );
    return true;
  }

  const reason = `${options.getString('reason') || 'No reason given'} (by ${user.tag})`;
  const target = options.getUser('user');
  const member = target ? await guild.members.fetch(target.id).catch(() => null) : null;

  const protectedIds = [user.id, guild.ownerId, interaction.client.user.id];
  if (target && protectedIds.includes(target.id)) {
    await reply("❌ You can't use this on yourself, the owner or the bot.");
    return true;
  }

  const logAction = (title, text) => alert(guild, title, `${text}\n**Reason:** ${reason}`, COLORS.info);

  switch (interaction.commandName) {
    case 'ban':
      await ban();
      break;
    case 'kick':
      await kick();
      break;
    case 'role':
      await changeRole();
      break;
    case 'timeout':
      await timeout();
      break;
    case 'lockdown':
      await lockdown();
      break;
    case 'security':
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      await interaction.editReply({ embeds: [await securityStatus(guild)] });
      break;
    default:
      break;
  }
  return true;

  async function ban() {
    if (member && !member.bannable) {
      await reply("❌ I can't ban them (their role is higher than mine).");
      return;
    }
    const days = options.getInteger('delete_messages') ?? 0;
    await guild.bans.create(target.id, { reason, deleteMessageSeconds: days * 86400 });
    await reply(`🔨 Banned **${target.tag}**.`);
    await logAction('🔨 Banned', `${target} (${target.tag})`);
  }

  async function kick() {
    if (!member) {
      await reply('❌ They are not in the server.');
      return;
    }
    if (!member.kickable) {
      await reply("❌ I can't kick them (their role is higher than mine).");
      return;
    }
    await member.kick(reason);
    await reply(`👢 Kicked **${target.tag}**.`);
    await logAction('👢 Kicked', `${target} (${target.tag})`);
  }

  async function changeRole() {
    const role = options.getRole('role');
    const removing = options.getBoolean('remove') ?? false;

    if (!member) {
      await reply('❌ They are not in the server.');
      return;
    }
    if (role.id === guild.id || role.managed) {
      await reply("❌ That role can't be given by hand.");
      return;
    }
    if (!role.editable) {
      await reply("❌ That role is higher than mine, so I can't manage it.");
      return;
    }

    if (removing) {
      await member.roles.remove(role, reason);
      await reply(`➖ Removed ${role} from **${target.tag}**.`);
      await logAction('➖ Role removed', `${role} from ${target}`);
      return;
    }

    await member.roles.add(role, reason);
    const isPowerful = (role.permissions.bitfield & DANGEROUS) !== 0n;
    const warning = isPowerful ? '\n⚠️ This role has powerful permissions.' : '';
    await reply(`➕ Gave ${role} to **${target.tag}**.${warning}`);
    await logAction('➕ Role given', `${role} to ${target}`);
  }

  async function timeout() {
    const duration = options.getInteger('duration');

    if (!member) {
      await reply('❌ They are not in the server.');
      return;
    }
    if (!member.moderatable) {
      await reply("❌ I can't time them out (they are an admin or above me).");
      return;
    }

    await member.timeout(duration || null, reason);

    if (!duration) {
      await reply(`🔊 Removed the timeout from **${target.tag}**.`);
      await logAction('🔊 Timeout removed', `${target}`);
      return;
    }
    const label = TIMEOUT_CHOICES.find((choice) => choice.value === duration).name;
    await reply(`🔇 Timed out **${target.tag}** for ${label}.`);
    await logAction(`🔇 Timeout (${label})`, `${target}`);
  }

  async function lockdown() {
    const turnOn = options.getString('state') === 'on';
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const changed = await setLockdown(guild, turnOn, `Manual, by ${user.tag}`);
    if (!changed) {
      await interaction.editReply(`Lockdown was already ${turnOn ? 'on' : 'off'}.`);
      return;
    }
    await interaction.editReply(turnOn ? '🔒 Lockdown is ON.' : '🔓 Lockdown is OFF.');
  }
}

async function securityStatus(guild) {
  await guild.fetch();

  const powerfulRoles = guild.roles.cache
    .filter((role) => role.permissions.bitfield & DANGEROUS)
    .sort((a, b) => b.position - a.position)
    .map((role) => role.name);
  const webhooks = await guild.fetchWebhooks().catch(() => null);
  const members = await guild.members.fetch();
  const bots = members.filter((member) => member.user.bot).map((member) => member.user.tag);

  const check = (isGood) => (isGood ? '✅' : '⚠️');
  const strongVerification = guild.verificationLevel >= GuildVerificationLevel.High;
  const filtersEveryone = guild.explicitContentFilter === GuildExplicitContentFilter.AllMembers;
  const requires2fa = guild.mfaLevel === GuildMFALevel.Elevated;
  const noWebhooks = !webhooks?.size;

  const lockdownText = state.lockdown
    ? `🔒 ON since <t:${Math.floor(state.lockdown.since / 1000)}:R>\n${state.lockdown.reason}`
    : '🔓 Off';

  return new EmbedBuilder()
    .setColor(state.lockdown ? COLORS.danger : COLORS.ok)
    .setTitle('🛡️ Security status')
    .addFields(
      { name: 'Lockdown', value: lockdownText, inline: true },
      {
        name: 'Verification',
        value: `${check(strongVerification)} ${GuildVerificationLevel[guild.verificationLevel]}`,
        inline: true,
      },
      {
        name: 'Content filter',
        value: `${check(filtersEveryone)} ${GuildExplicitContentFilter[guild.explicitContentFilter]}`,
        inline: true,
      },
      {
        name: '2FA for moderators',
        value: `${check(requires2fa)} ${requires2fa ? 'Required' : 'Not required'}`,
        inline: true,
      },
      { name: 'Webhooks', value: `${check(noWebhooks)} ${webhooks?.size ?? '?'}`, inline: true },
      { name: 'Members', value: String(members.size), inline: true },
      { name: 'Bots', value: bots.join('\n') || 'none' },
      { name: 'Roles with powerful permissions', value: powerfulRoles.join('\n') || 'none' },
    )
    .setTimestamp();
}

module.exports = { COMMANDS, handleAdminCommand };
