# UKH Software Engineering Discord bot

Server setup scripts and the always-on bot for the UKH-Community Discord server (University of Kurdistan Hewlêr, Software Engineering students). Node.js + discord.js, runs 24/7 on a Linux VPS with PM2.

Built and maintained by [Bawan Goran](https://github.com/BawanXg).

- `/deadline add | list | remove`: homework and exam deadlines, with reminders 1 day and 1 hour before, plus a weekly summary on Sundays
- Self-roles menu in #roles (year and Reminders)
- Owner-only commands (only the user in `ADMIN_ID`): `/brodare` ban, `/hasalera` kick, `/sherakam` give/take role, `/bedangba` timeout, `/lockdown`, `/security`
- Security guards: anti-nuke (mass deletes/bans, permission grabs, webhooks, bots added), anti-raid (join floods, new accounts), message-flood guard, emergency lockdown

## Run 24/7 on a VPS (Ubuntu)

```bash
# 1. Node.js 22 and PM2
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt install -y nodejs git
npm install -g pm2

# 2. Download
git clone https://github.com/BawanXg/ukh-discord-bot.git /opt/ukh-bot
cd /opt/ukh-bot
npm ci --omit=dev

# 3. Secrets
cp .env.example .env
nano .env          # paste DISCORD_TOKEN, GUILD_ID and ADMIN_ID, then Ctrl+O, Enter, Ctrl+X
chmod 600 .env

# 4. Restore the saved assignments as deadlines (no Discord posts)
node add-assignments.js --no-post

# 5. Start and keep running after reboots
pm2 start ecosystem.config.js
pm2 save
pm2 startup        # run the command it prints
pm2 logs ukh-bot   # should say: /deadline is ready
```

Only run the bot in one place at a time, or every reminder is sent twice.

## Update after changing the code

```bash
cd /opt/ukh-bot && git pull && npm ci --omit=dev && pm2 restart ukh-bot
```

## Setup scripts (run once, safe to re-run)

| Command | What it does |
|---|---|
| `npm run setup` | Creates roles, categories and channels |
| `npm run info` | Posts or updates #welcome, #rules and the #roles menu |
| `node harden-server.js --apply` | Security audit: safe role permissions, removes webhooks/foreign invites. Without `--apply` it only reports |
| `npm run safety` | Verification level, content filter, AutoMod rules |
| `node setup-bots-role.js` | Makes the Bots role the hidden top role |
| `npm run assignments` | Posts new entries from `assignments.json` (stop the bot first) |
| `npm run reset -- --confirm` | **Deletes every channel.** Without `--confirm` it only lists them |
