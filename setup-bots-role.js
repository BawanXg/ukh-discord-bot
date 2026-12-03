// Makes 🤖 Bots the most powerful role, but hidden:
//  - Administrator permission
//  - placed above 👑 Admin (just under the bot's own integration role)
//  - not shown separately in the member list, and no color, so its members
//    still look like Admins (the Admin role's gold color and group show instead)
// Gives the role to the server owner and to this bot. Safe to re-run.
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
    colors: { primaryColor: 0 }, // no color, so the name color comes from Admin
    reason: 'Hidden top role',
  });
  console.log('updated Bots: Administrator, hidden in member list, no color');

  // Place it right above Admin. The bot can't move roles above its own top role,
  // and its own integration role is already the highest, so this always fits.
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
