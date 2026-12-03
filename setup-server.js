// Builds the UKH Software Engineering server: roles, categories, channels.
// Safe to re-run: anything that already exists (same name) is skipped.
const { ChannelType, PermissionFlagsBits: P } = require('discord.js');
const { runWithGuild, fancy } = require('./lib/bot');

// ---------- Roles (top of list = highest in the hierarchy) ----------
const ROLES = [
  // Most powerful role, but hidden: no color and not shown as its own group,
  // so its members look like Admins. See setup-bots-role.js.
  { key: 'bot', name: `🤖 ${fancy('Bots', 'bold')}`, color: 0, hoist: false,
    permissions: [P.Administrator] },
  { key: 'admin', name: `👑 ${fancy('Admin', 'bold')}`, color: 0xf1c40f, hoist: true,
    permissions: [P.Administrator] },
  { key: 'mod', name: `🛡️ ${fancy('Moderator', 'bold')}`, color: 0xe74c3c, hoist: true,
    permissions: [P.ManageMessages, P.ManageThreads, P.ModerateMembers, P.KickMembers,
      P.MuteMembers, P.DeafenMembers, P.MoveMembers, P.MentionEveryone, P.ManageEvents] },
  { key: 'student', name: `💻 ${fancy('Software Engineer', 'bold')}`, color: 0x3498db, hoist: true,
    permissions: [] },
  { key: 'y1', name: `🥚 ${fancy('1st Year')}`, color: 0x2ecc71, permissions: [] },
  { key: 'y2', name: `🐣 ${fancy('2nd Year')}`, color: 0x1abc9c, permissions: [] },
  { key: 'y3', name: `🐥 ${fancy('3rd Year')}`, color: 0x9b59b6, permissions: [] },
  { key: 'y4', name: `🦅 ${fancy('4th Year')}`, color: 0xe67e22, permissions: [] },
  { key: 'remind', name: `🔔 ${fancy('Reminders')}`, color: 0xff6b81, mentionable: true, permissions: [] },
];

// ---------- Channels ----------
// access: 'readonly' = everyone reads, only Admin/Mod post. 'staff' = hidden from non-staff.
const T = ChannelType.GuildText;
const V = ChannelType.GuildVoice;
const ch = (emoji, name, type = T, topic) => ({ name: `${emoji}┃${fancy(name)}`, type, topic });
const vc = (emoji, name, userLimit = 0) => ({ name: `${emoji} ${fancy(name)}`, type: V, userLimit });

const LAYOUT = [
  { category: `📌 ${fancy('INFO', 'bold')}`, access: 'readonly', channels: [
    ch('👋', 'welcome', T, 'Welcome to the UKH Software Engineering community!'),
    ch('📜', 'rules', T, 'Read these before posting.'),
    ch('🎭', 'roles', T, 'Pick your year and turn deadline reminders on or off.'),
    ch('📢', 'announcements', T, 'Important news from the admins.'),
  ] },
  { category: `📚 ${fancy('HOMEWORK', 'bold')}`, channels: [
    ch('📝', 'assignments', T, 'New assignments: course, description, due date.'),
    ch('📥', 'homework-uploads', T, 'Upload your homework files here. Format: [Course] Title – Due date'),
    ch('❓', 'homework-help', T, 'Stuck? Ask here (no copying full solutions).'),
    ch('📂', 'resources', T, 'Slides, notes, books, past exams.'),
  ] },
  { category: `⏰ ${fancy('REMINDERS', 'bold')}`, channels: [
    ch('⏰', 'deadlines', T, 'Post upcoming deadlines and ping @Reminders.'),
    ch('📅', 'exams', T, 'Midterms, finals and quiz dates.'),
  ] },
  { category: `💬 ${fancy('COMMUNITY', 'bold')}`, channels: [
    ch('💬', 'general', T, 'Talk about anything.'),
    ch('😂', 'memes', T, 'Memes and fun stuff.'),
    ch('🔗', 'useful-links', T, 'Tools, tutorials and cool links.'),
  ] },
  { category: `💻 ${fancy('SOFTWARE ENGINEERING', 'bold')}`, channels: [
    ch('🐞', 'code-help', T, 'Paste code in ```code blocks``` and describe the problem.'),
    ch('🚀', 'projects', T, 'Show off and plan your projects.'),
    ch('🐙', 'github', T, 'Repos, PRs and GitHub updates.'),
  ] },
  { category: `🔊 ${fancy('VOICE', 'bold')}`, channels: [
    vc('📖', 'Study Room'),
    vc('👥', 'Group Project', 6),
    vc('🎧', 'Chill Lounge'),
    vc('🎮', 'Gaming'),
  ] },
  { category: `🔒 ${fancy('STAFF', 'bold')}`, access: 'staff', channels: [
    ch('🛡️', 'staff-chat', T, 'Admins and moderators only.'),
    ch('📋', 'logs', T, 'Bot and moderation logs.'),
  ] },
];

// Discord stores text channel names lowercased; compare the same way.
const norm = (s) => s.toLowerCase().replace(/\s+/g, '-');

function overwritesFor(access, guild, roles) {
  const staff = [roles.admin, roles.mod].filter(Boolean);
  if (access === 'readonly') {
    return [
      { id: guild.roles.everyone.id, allow: [P.ViewChannel], deny: [P.SendMessages, P.CreatePublicThreads] },
      ...staff.map((r) => ({ id: r.id, allow: [P.SendMessages] })),
    ];
  }
  if (access === 'staff') {
    return [
      { id: guild.roles.everyone.id, deny: [P.ViewChannel] },
      ...staff.map((r) => ({ id: r.id, allow: [P.ViewChannel] })),
    ];
  }
  return [];
}

async function ensureRole(guild, def) {
  const existing = guild.roles.cache.find((r) => r.name === def.name);
  if (existing) {
    console.log(`skip    role ${def.name}`);
    return existing;
  }
  const role = await guild.roles.create({
    name: def.name,
    colors: { primaryColor: def.color },
    hoist: !!def.hoist,
    mentionable: !!def.mentionable,
    permissions: def.permissions,
    reason: 'Server setup',
  });
  console.log(`created role ${def.name}`);
  return role;
}

async function ensureChannel(guild, def, parent, permissionOverwrites) {
  const existing = guild.channels.cache.find(
    (c) => c.type === def.type && norm(c.name) === norm(def.name) &&
      (c.parentId ?? null) === (parent?.id ?? null),
  );
  if (existing) {
    console.log(`skip    ${def.name}`);
    return existing;
  }
  const created = await guild.channels.create({
    name: def.name,
    type: def.type,
    parent: parent?.id,
    topic: def.topic,
    userLimit: def.userLimit || undefined,
    permissionOverwrites,
    reason: 'Server setup',
  });
  console.log(`created ${def.name}`);
  return created;
}

runWithGuild(async (guild) => {
  const roles = {};
  for (const def of ROLES) roles[def.key] = await ensureRole(guild, def);

  let welcome;
  for (const group of LAYOUT) {
    const overwrites = overwritesFor(group.access, guild, roles);
    const category = await ensureChannel(
      guild, { name: group.category, type: ChannelType.GuildCategory }, null, overwrites,
    );
    for (const def of group.channels) {
      const c = await ensureChannel(guild, def, category, overwrites);
      if (def.name.includes(fancy('welcome'))) welcome = c;
    }
  }

  if (welcome && guild.systemChannelId !== welcome.id) {
    await guild.setSystemChannel(welcome, 'Join messages go to #welcome');
    console.log('set     join messages -> welcome');
  }
  console.log('Done.');
});
