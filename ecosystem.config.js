// PM2 config for running the bot 24/7 on a Linux server (e.g. a Hostinger VPS).
//   pm2 start ecosystem.config.js   start it
//   pm2 logs ukh-bot                see its output
//   pm2 restart ukh-bot             after changing code
module.exports = {
  apps: [{
    name: 'ukh-bot',
    script: 'reminder-bot.js',
    cwd: __dirname,
    autorestart: true,
    restart_delay: 10000, // wait 10 s before restarting after a crash
    max_memory_restart: '200M',
    env: { NODE_ENV: 'production' },
  }],
};
