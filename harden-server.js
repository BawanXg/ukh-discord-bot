// Audits the server and closes the holes raiders and "nukers" use. Safe to re-run.
//   node harden-server.js           show what it would change
//   node harden-server.js --apply   make the changes
const {
  PermissionFlagsBits: P, PermissionsBitField, GuildVerificationLevel,
  GuildExplicitContentFilter, GuildMFALevel, OverwriteType,
} = require('discord.js');
const { runWithGuild, fancy } = require('./lib/bot');
const { ADMIN_ID, DANGEROUS, BASIC } = require('./lib/security');

const apply = process.argv.includes('--apply');
const bits = (list) => new PermissionsBitField(list).bitfield;
const names = (b) => new PermissionsBitField(b).toArray().join(', ');

// Admins: moderate people and messages, but can't touch roles, channels, webhooks or server settings.
// That way a stolen Admin account can't wreck the server. Only Bots-role holders (you) can.
const ADMIN_PERMS = bits([...BASIC, P.ManageMessages, P.ManageThreads, P.ManageNicknames, P.KickMembers,
  P.BanMembers, P.ModerateMembers, P.MuteMembers, P.DeafenMembers, P.MoveMembers, P.MentionEveryone,
  P.ManageEvents, P.CreateEvents, P.ViewAuditLog, P.CreateInstantInvite, P.PinMessages, P.PrioritySpeaker]);
const MOD_PERMS = bits([...BASIC, P.ManageMessages, P.ManageThreads, P.KickMembers, P.ModerateMembers,
  P.MuteMembers, P.DeafenMembers, P.MoveMembers, P.ManageEvents, P.CreateInstantInvite, P.PinMessages]);
const EVERYONE_PERMS = bits(BASIC);

runWithGuild(async (guild) => {
  if (!ADMIN_ID) throw new Error('ADMIN_ID missing in .env');
  const changes = [];
  const fix = async (what, fn) => {
    changes.push(what);
    console.log(`${apply ? 'fix ' : 'would fix'}  ${what}`);
    if (apply) await fn();
  };
  const ok = (what) => console.log(`ok         ${what}`);

  const role = (name) => guild.roles.cache.find((r) => r.name === name);
  const botsRole = role(`🤖 ${fancy('Bots', 'bold')}`);
  const adminRole = role(`👑 ${fancy('Admin', 'bold')}`);
  const modRole = role(`🛡️ ${fancy('Moderator', 'bold')}`);
  const trusted = new Set([ADMIN_ID, guild.ownerId, guild.client.user.id]);

  // 1. Server settings
  if (guild.verificationLevel < GuildVerificationLevel.High) {
    await fix('verification level -> High (verified email, account 5+ min old, member 10+ min before chatting)',
      () => guild.setVerificationLevel(GuildVerificationLevel.High));
  } else ok('verification level');
  if (guild.explicitContentFilter !== GuildExplicitContentFilter.AllMembers) {
    await fix('explicit content filter -> all members', () => guild.setExplicitContentFilter(GuildExplicitContentFilter.AllMembers));
  } else ok('explicit content filter');
  if (guild.widgetEnabled) await fix('server widget -> off', () => guild.setWidgetSettings({ enabled: false }));
  else ok('server widget is off');

  // 2. Role permissions
  const setRole = async (r, perms, label) => {
    if (!r) return;
    if (r.permissions.bitfield !== perms) {
      const removed = r.permissions.bitfield & ~perms;
      await fix(`${label}: set safe permissions${removed ? ` (removing ${names(removed)})` : ''}`,
        () => r.setPermissions(perms, 'Security hardening'));
    } else ok(`${label} permissions`);
  };
  await setRole(guild.roles.everyone, EVERYONE_PERMS, '@everyone');
  await setRole(adminRole, ADMIN_PERMS, 'Admin role');
  await setRole(modRole, MOD_PERMS, 'Moderator role');
  for (const r of guild.roles.cache.values()) {
    if ([guild.id, botsRole?.id, adminRole?.id, modRole?.id].includes(r.id) || r.managed) continue;
    const bad = r.permissions.bitfield & DANGEROUS;
    if (bad) await fix(`${r.name}: remove ${names(bad)}`, () => r.setPermissions(r.permissions.bitfield & ~bad));
  }

  // 3. Who holds powerful roles
  const members = await guild.members.fetch();
  if (botsRole) {
    for (const m of botsRole.members.values()) {
      if (!trusted.has(m.id)) await fix(`take Bots role from ${m.user.tag} (only you and the bot may have it)`, () => m.roles.remove(botsRole));
    }
  }
  for (const m of members.filter((x) => x.user.bot && x.id !== guild.client.user.id).values()) {
    console.log(`warning    other bot in server: ${m.user.tag}. Kick it unless you trust it.`);
  }

  // 4. Channel permission overwrites that hand out powerful permissions
  for (const ch of guild.channels.cache.values()) {
    for (const ow of ch.permissionOverwrites?.cache.values() ?? []) {
      if (ow.type === OverwriteType.Member && trusted.has(ow.id)) continue;
      const bad = ow.allow.bitfield & DANGEROUS;
      if (bad) await fix(`#${ch.name}: remove ${names(bad)} from an override`, () => ow.edit(
        Object.fromEntries(new PermissionsBitField(bad).toArray().map((k) => [k, null])),
      ));
    }
  }

  // 5. Webhooks (used to spam and to fake messages)
  const hooks = await guild.fetchWebhooks();
  for (const h of hooks.values()) {
    if (h.owner?.id && trusted.has(h.owner.id)) { ok(`webhook ${h.name} (yours)`); continue; }
    await fix(`delete webhook "${h.name}" in #${h.channel?.name}`, () => h.delete('Security hardening'));
  }
  if (!hooks.size) ok('no webhooks');

  // 6. Invites made by people other than you
  const invites = await guild.invites.fetch();
  for (const inv of invites.values()) {
    if (inv.inviterId && trusted.has(inv.inviterId)) continue;
    await fix(`delete invite ${inv.code} made by ${inv.inviter?.tag ?? 'unknown'}`, () => inv.delete('Security hardening'));
  }

  // 7. Things only the owner can do in the Discord app
  if (guild.mfaLevel !== GuildMFALevel.Elevated) {
    console.log('ACTION     Turn on "Require 2FA for moderator actions" (Server Settings > Safety Setup > Permissions). Only the owner can.');
  } else ok('2FA required for moderators');

  console.log(changes.length
    ? `\n${changes.length} change(s) ${apply ? 'made' : 'to make. Re-run with --apply'}.`
    : '\nEverything is already secure.');
});
