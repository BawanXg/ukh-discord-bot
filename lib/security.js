// Security guards: anti-nuke, anti-raid, flood guard, lockdown.
// "Trusted" = ADMIN_ID, the server owner and this bot. Everyone else is watched.
const fs = require('node:fs');
const path = require('node:path');
const {
  AuditLogEvent: A, PermissionFlagsBits: P, PermissionsBitField,
  GuildVerificationLevel, EmbedBuilder,
} = require('discord.js');
const { findChannel } = require('./bot');

const ADMIN_ID = (process.env.ADMIN_ID || '').trim();
const MIN_ACCOUNT_AGE_DAYS = Number(process.env.MIN_ACCOUNT_AGE_DAYS ?? 7);
const RAID_JOIN_LIMIT = Number(process.env.RAID_JOIN_LIMIT ?? 5); // joins per minute that trigger lockdown
const MINUTE = 60_000;

// Permissions that can be used to wreck a server or take it over.
const DANGEROUS = new PermissionsBitField([
  P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.ManageWebhooks,
  P.ManageGuildExpressions, P.BanMembers, P.KickMembers, P.ModerateMembers,
  P.MentionEveryone, P.ManageNicknames, P.ManageMessages, P.ManageThreads, P.ViewAuditLog,
]).bitfield;

// What everyone gets. No invites, no @everyone pings, no external apps, no TTS.
const BASIC = [
  P.ViewChannel, P.SendMessages, P.SendMessagesInThreads, P.ReadMessageHistory, P.EmbedLinks,
  P.AttachFiles, P.AddReactions, P.UseExternalEmojis, P.UseExternalStickers, P.Connect, P.Speak,
  P.Stream, P.UseVAD, P.UseApplicationCommands, P.ChangeNickname, P.CreatePublicThreads,
  P.UseEmbeddedActivities, P.UseSoundboard, P.SendVoiceMessages, P.SendPolls, P.UseExternalSounds,
  P.RequestToSpeak,
];
// What lockdown takes away from @everyone.
const LOCKDOWN_REMOVE = [
  P.SendMessages, P.SendMessagesInThreads, P.CreatePublicThreads, P.CreatePrivateThreads,
  P.AddReactions, P.Connect, P.Speak, P.CreateInstantInvite,
];

const isTrusted = (guild, id) => id === ADMIN_ID || id === guild.ownerId || id === guild.client.user.id;

// ---------- State (survives restarts) ----------
const STATE_FILE = path.join(__dirname, '..', 'data', 'security.json');
function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return { lockdown: null }; }
}
function saveState() {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(`${STATE_FILE}.tmp`, JSON.stringify(state, null, 2));
  fs.renameSync(`${STATE_FILE}.tmp`, STATE_FILE);
}
const state = loadState();

// ---------- Alerts ----------
async function alert(guild, title, description, color = 0xe74c3c) {
  console.log(`[security] ${title}: ${description.replace(/\n/g, ' | ')}`);
  const embed = new EmbedBuilder().setColor(color).setTitle(title).setDescription(description).setTimestamp();
  await findChannel(guild, 'logs')?.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => {});
  if (color === 0xe74c3c && ADMIN_ID) {
    const admin = await guild.client.users.fetch(ADMIN_ID).catch(() => null);
    await admin?.send({ embeds: [embed] }).catch(() => {});
  }
}

// ---------- Punishment ----------
const punishedAt = new Map();
async function punish(guild, userId, why) {
  if (isTrusted(guild, userId)) return;
  if (Date.now() - (punishedAt.get(userId) ?? 0) < MINUTE) return; // already handled
  punishedAt.set(userId, Date.now());

  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) return alert(guild, '🚨 Threat left the server', `<@${userId}>: ${why}`);

  if (member.user.bot) {
    await member.ban({ reason: `Anti-nuke: ${why}` }).catch((e) => console.error(e.message));
    return alert(guild, '🚨 Rogue bot banned', `${member.user.tag} (${userId})\n${why}`);
  }

  const roles = member.roles.cache.filter((r) => r.id !== guild.id && !r.managed && r.editable);
  await member.roles.remove(roles, `Anti-nuke: ${why}`).catch((e) => console.error(e.message));
  if (member.moderatable) await member.timeout(24 * 60 * MINUTE, `Anti-nuke: ${why}`).catch(() => {});
  return alert(guild, '🚨 Member quarantined',
    `${member} (${member.user.tag})\n**Why:** ${why}\n**Removed roles:** ${roles.map((r) => r.name).join(', ') || 'none'}\n`
    + 'Timed out for 24 hours. If this was a mistake, give the roles back with `/sherakam` and remove the timeout with `/bedangba duration:Remove`.');
}

// Count actions per person; punish when they go over the limit within a minute.
const strikes = new Map();
async function strike(guild, userId, kind, limit, detail) {
  const key = `${userId}:${kind}`;
  const recent = (strikes.get(key) ?? []).filter((t) => Date.now() - t < MINUTE);
  recent.push(Date.now());
  strikes.set(key, recent);
  await alert(guild, `⚠️ ${kind}`, `By <@${userId}> (${recent.length}/${limit} per minute)\n${detail}`, 0xf39c12);
  if (recent.length >= limit) await punish(guild, userId, `${kind} ${recent.length}× in a minute`);
}

// ---------- Anti-nuke (audit log) ----------
const gainedDangerous = (oldV, newV) => (BigInt(newV ?? 0) & ~BigInt(oldV ?? 0)) & DANGEROUS;
const permNames = (bits) => new PermissionsBitField(bits).toArray().join(', ');

async function onAuditEntry(entry, guild) {
  const by = entry.executorId;
  if (!by || isTrusted(guild, by)) return;
  const target = entry.targetId;
  const changes = entry.changes ?? [];

  switch (entry.action) {
    case A.BotAdd: {
      const bot = await guild.members.fetch(target).catch(() => null);
      await bot?.ban({ reason: 'Anti-nuke: bots can only be added by the owner' }).catch(() => {});
      return strike(guild, by, 'Bot added', 1, `Bot <@${target}> was banned automatically.`);
    }
    case A.WebhookCreate: {
      const hook = await guild.client.fetchWebhook(target).catch(() => null);
      await hook?.delete('Anti-nuke: webhooks can only be made by the owner').catch(() => {});
      return strike(guild, by, 'Webhook created', 1, 'The webhook was deleted automatically.');
    }
    case A.RoleUpdate: {
      const c = changes.find((x) => x.key === 'permissions');
      const gained = c && gainedDangerous(c.old, c.new);
      if (!gained) return;
      const role = guild.roles.cache.get(target);
      await role?.setPermissions(BigInt(c.old ?? 0), 'Anti-nuke: revert dangerous permissions').catch(() => {});
      return strike(guild, by, 'Role given dangerous permissions', 1,
        `Role <@&${target}> gained: ${permNames(gained)}\nReverted automatically.`);
    }
    case A.MemberRoleUpdate: {
      const added = changes.find((x) => x.key === '$add')?.new ?? [];
      const bad = added.map((r) => guild.roles.cache.get(r.id)).filter((r) => r && (r.permissions.bitfield & DANGEROUS));
      if (!bad.length) return;
      const member = await guild.members.fetch(target).catch(() => null);
      await member?.roles.remove(bad, 'Anti-nuke: only the owner can give powerful roles').catch(() => {});
      return strike(guild, by, 'Powerful role given', 1,
        `<@${target}> got ${bad.map((r) => r.name).join(', ')}. Removed automatically.`);
    }
    case A.ChannelOverwriteCreate:
    case A.ChannelOverwriteUpdate: {
      const c = changes.find((x) => x.key === 'allow');
      const gained = c && gainedDangerous(c.old, c.new);
      if (!gained) return;
      return strike(guild, by, 'Channel permission escalation', 1, `In <#${target}>: ${permNames(gained)}`);
    }
    case A.MemberPrune: return strike(guild, by, 'Member prune', 1, 'Mass-kick of inactive members.');
    case A.GuildUpdate: return strike(guild, by, 'Server settings changed', 1, changes.map((x) => x.key).join(', '));
    case A.AutoModerationRuleDelete:
    case A.AutoModerationRuleUpdate: return strike(guild, by, 'AutoMod rule changed', 1, `Rule ${target}`);
    case A.IntegrationCreate: return strike(guild, by, 'Integration added', 1, `Integration ${target}`);
    case A.ChannelDelete: return strike(guild, by, 'Channel deleted', 2, `#${changes.find((x) => x.key === 'name')?.old ?? target}`);
    case A.RoleDelete: return strike(guild, by, 'Role deleted', 2, changes.find((x) => x.key === 'name')?.old ?? target);
    case A.MemberBanAdd: return strike(guild, by, 'Member banned', 3, `<@${target}>`);
    case A.MemberKick: return strike(guild, by, 'Member kicked', 3, `<@${target}>`);
    case A.ChannelCreate: return strike(guild, by, 'Channel created', 5, `<#${target}>`);
    case A.RoleCreate: return strike(guild, by, 'Role created', 5, `<@&${target}>`);
    case A.EmojiDelete:
    case A.StickerDelete: return strike(guild, by, 'Emoji/sticker deleted', 3, String(target));
    default:
  }
}

// ---------- Anti-raid (joins) ----------
let joins = [];
async function onMemberJoin(member) {
  const { guild, user } = member;
  if (user.bot) return; // bots are handled by the BotAdd audit log check

  joins = joins.filter((t) => Date.now() - t < MINUTE);
  joins.push(Date.now());
  if (joins.length >= RAID_JOIN_LIMIT && !state.lockdown) {
    await setLockdown(guild, true, `Auto: ${joins.length} joins in one minute`);
  }

  const kickWith = async (msg, why) => {
    await user.send(msg).catch(() => {});
    await member.kick(why).catch(() => {});
    await alert(guild, '🛡️ Join blocked', `${user.tag} (${user.id}): ${why}`, 0xf39c12);
  };

  if (state.lockdown) {
    return kickWith(`**${guild.name}** is locked down for safety right now. Please try again later.`, 'server is in lockdown');
  }
  const ageDays = (Date.now() - user.createdTimestamp) / (24 * 60 * MINUTE);
  if (ageDays < MIN_ACCOUNT_AGE_DAYS) {
    return kickWith(
      `Your Discord account is too new to join **${guild.name}** (must be ${MIN_ACCOUNT_AGE_DAYS}+ days old). `
      + 'If you are a UKH student, ask an admin to let you in.',
      `account only ${ageDays.toFixed(1)} days old`,
    );
  }
}

// ---------- Flood guard (messages) ----------
const recentMsgs = new Map();
async function onMessage(message) {
  if (!message.inGuild() || message.author.bot || message.webhookId) return;
  const { guild, member } = message;
  if (isTrusted(guild, message.author.id) || member?.permissions.has(P.ManageMessages)) return;

  const list = (recentMsgs.get(message.author.id) ?? []).filter((m) => Date.now() - m.t < 5000);
  list.push({ t: Date.now(), id: message.id, ch: message.channel });
  recentMsgs.set(message.author.id, list);
  if (list.length < 7) return;

  recentMsgs.delete(message.author.id);
  await member?.timeout(10 * MINUTE, 'Flood: 7+ messages in 5 seconds').catch(() => {});
  for (const ch of new Set(list.map((m) => m.ch))) {
    await ch.bulkDelete(list.filter((m) => m.ch === ch).map((m) => m.id), true).catch(() => {});
  }
  await alert(guild, '🌊 Message flood stopped', `${message.author} sent 7+ messages in 5 seconds. Messages deleted, timed out for 10 minutes.`, 0xf39c12);
}

// ---------- Lockdown ----------
async function setLockdown(guild, on, reason) {
  const everyone = guild.roles.everyone;
  if (on) {
    if (state.lockdown) return false;
    state.lockdown = {
      since: Date.now(), reason,
      verification: guild.verificationLevel,
      everyonePerms: everyone.permissions.bitfield.toString(),
    };
    saveState();
    await everyone.setPermissions(everyone.permissions.remove(LOCKDOWN_REMOVE), `Lockdown: ${reason}`);
    await guild.setVerificationLevel(GuildVerificationLevel.VeryHigh, 'Lockdown').catch(() => {});
    const until = new Date(Date.now() + 24 * 60 * MINUTE);
    await guild.setIncidentActions({ invitesDisabledUntil: until, dmsDisabledUntil: until }).catch(() => {});
    await alert(guild, '🔒 LOCKDOWN ON', `${reason}\nMembers can't post, talk or invite. Invites and DMs paused for 24 hours. New joins are kicked.\nTurn off with \`/lockdown state:Off\`.`);
    return true;
  }
  if (!state.lockdown) return false;
  const prev = state.lockdown;
  await everyone.setPermissions(BigInt(prev.everyonePerms), 'Lockdown off');
  await guild.setVerificationLevel(prev.verification, 'Lockdown off').catch(() => {});
  await guild.setIncidentActions({ invitesDisabledUntil: null, dmsDisabledUntil: null }).catch(() => {});
  state.lockdown = null;
  saveState();
  await alert(guild, '🔓 Lockdown off', reason, 0x2ecc71);
  return true;
}

module.exports = {
  ADMIN_ID, DANGEROUS, BASIC, isTrusted, alert, state,
  onAuditEntry, onMemberJoin, onMessage, setLockdown,
};
