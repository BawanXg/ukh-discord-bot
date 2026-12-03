// Turns on safety settings for opening the server to more people.
// Safe to re-run: settings are only changed if different, AutoMod rules with the same name are skipped.
const {
  GuildVerificationLevel, GuildExplicitContentFilter,
  AutoModerationRuleTriggerType: Trigger, AutoModerationRuleEventType,
  AutoModerationActionType: Action, AutoModerationRuleKeywordPresetType: Preset,
} = require('discord.js');
const { runWithGuild, fancy, findChannel } = require('./lib/bot');

runWithGuild(async (guild) => {
  // 1. Verification: verified email, account 5+ minutes old, member 10+ minutes before chatting.
  //    Only ever raised, never lowered (lockdown sets it even higher).
  if (guild.verificationLevel < GuildVerificationLevel.High) {
    await guild.setVerificationLevel(GuildVerificationLevel.High, 'Safety setup');
    console.log('set     verification level -> High');
  } else console.log('skip    verification level already High or above');

  // 2. Scan images/links in messages from everyone for explicit content
  if (guild.explicitContentFilter !== GuildExplicitContentFilter.AllMembers) {
    await guild.setExplicitContentFilter(GuildExplicitContentFilter.AllMembers, 'Safety setup');
    console.log('set     explicit content filter -> all members');
  } else console.log('skip    explicit content filter already on');

  // 3. AutoMod rules. Staff roles are exempt; alerts go to #logs.
  const logs = findChannel(guild, 'logs');
  const staff = ['👑 Admin', '🛡️ Moderator', '🤖 Bots']
    .map((n) => { const [e, w] = n.split(' '); return guild.roles.cache.find((r) => r.name === `${e} ${fancy(w, 'bold')}`); })
    .filter(Boolean).map((r) => r.id);
  const block = (msg) => ({ type: Action.BlockMessage, metadata: { customMessage: msg } });
  const alert = logs ? [{ type: Action.SendAlertMessage, metadata: { channel: logs.id } }] : [];

  const RULES = [
    { name: '🚫 Block spam', triggerType: Trigger.Spam,
      actions: [block('This looks like spam.'), ...alert] },
    { name: '🚫 Block mass mentions', triggerType: Trigger.MentionSpam,
      triggerMetadata: { mentionTotalLimit: 5, mentionRaidProtectionEnabled: true },
      actions: [block('Too many mentions in one message.'), ...alert,
        { type: Action.Timeout, metadata: { durationSeconds: 600 } }] },
    { name: '🚫 Block bad words', triggerType: Trigger.KeywordPreset,
      triggerMetadata: { presets: [Preset.Profanity, Preset.SexualContent, Preset.Slurs] },
      actions: [block('Please keep it respectful.')] },
    { name: '🚫 Block server invites', triggerType: Trigger.Keyword,
      triggerMetadata: { regexPatterns: ['(discord\\.gg|discord(app)?\\.com/invite)/\\S+'] },
      actions: [block('Invite links to other servers are not allowed.'), ...alert] },
    // Fake "free Nitro" / Steam gift links: the #1 way Discord accounts get stolen.
    { name: '🚫 Block scam links', triggerType: Trigger.Keyword,
      triggerMetadata: {
        keywordFilter: ['*free nitro*', '*nitro for free*', '*free discord nitro*', '*claim your nitro*',
          '*steam gift*', '*gift from steam*', '*crypto giveaway*', '*grabify*', '*iplogger*'],
        // Look-alike domains only. Real discord.com, discord.gg, discord.gift and steamcommunity.com never match.
        regexPatterns: [
          '(dlscord|d1scord|disc0rd|discorcl|dicsord|discrod|disocrd|discordd|diiscord|dsicord)\\.',
          'discord-?(gift|nitro|give)s?\\.|discord-app\\.',
          '(discordnitro|nitro-?gift|free-?nitro)s?\\.',
          '(stearncommunity|steancommunity|steamcornmunity|steamcommunlty|steamcommunity\\.(ru|com\\.ru|ru\\.com|xyz|site))',
        ],
      },
      actions: [block('This looks like a scam link. Never log in through links you get in chat.'), ...alert,
        { type: Action.Timeout, metadata: { durationSeconds: 3600 } }] },
  ];

  const existing = await guild.autoModerationRules.fetch();
  for (const rule of RULES) {
    if (existing.some((r) => r.name === rule.name)) {
      console.log(`skip    automod ${rule.name}`);
      continue;
    }
    await guild.autoModerationRules.create({
      ...rule,
      eventType: AutoModerationRuleEventType.MessageSend,
      enabled: true,
      exemptRoles: staff,
      reason: 'Safety setup',
    });
    console.log(`created automod ${rule.name}`);
  }
  console.log('Done.');
});
