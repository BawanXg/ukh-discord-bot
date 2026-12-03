const { ChannelType } = require('discord.js');
const { runWithGuild } = require('./lib/bot');

const confirm = process.argv.includes('--confirm');

runWithGuild(async (guild) => {
  const channels = [...guild.channels.cache.values()].sort(
    (a, b) => (a.type === ChannelType.GuildCategory) - (b.type === ChannelType.GuildCategory),
  );

  console.log(`${guild.name}: ${channels.length} channel(s)`);
  if (!confirm) {
    for (const c of channels) console.log(`  would delete  ${ChannelType[c.type]}  ${c.name}`);
    console.log('\nDry run only. Re-run with --confirm to delete.');
    return;
  }

  for (const c of channels) {
    try {
      await c.delete('Server reset');
      console.log(`deleted  ${c.name}`);
    } catch (err) {
      console.log(`kept     ${c.name} (${err.message})`);
    }
  }
  console.log('Done.');
});
