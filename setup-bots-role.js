const { PermissionFlagsBits: P } = require('discord.js');
const { runWithGuild, fancy } = require('./lib/bot');

const BOTS = `🤖 ${fancy('Bots', 'bold')}`;
const ADMIN = `👑 ${fancy('Admin', 'bold')}`;

runWithGuild(async (guild) => {
  const bots = guild.roles.cache.find((r) => r.name === BOTS);
  const admin = guild.roles.cache.find((r) => r.name === ADMIN);
  if (!bots || !admin) throw new Error('Bots or Admin role not found. Run npm run setup first.');

  await bots.edit({
    permissions: [P.Administrator],
    hoist: false,
    colors: { primaryColor: 0 },
    reason: 'Hidden top role',
  });
  console.log('updated Bots: Administrator, hidden in member list, no color');

  if (bots.position <= admin.position) {
    await bots.setPosition(admin.position, { reason: 'Bots above Admin' });
  }
  await guild.roles.fetch();
  console.log(`position Bots=${guild.roles.cache.get(bots.id).position}, Admin=${guild.roles.cache.get(admin.id).position}`);

  for (const id of [guild.ownerId, guild.client.user.id]) {
    const member = await guild.members.fetch(id);
    if (member.roles.cache.has(bots.id)) {
      console.log(`skip    ${member.user.tag} already has Bots`);
    } else {
      await member.roles.add(bots, 'Hidden top role');
      console.log(`gave    Bots to ${member.user.tag}`);
    }
  }
  console.log('Done.');
});
