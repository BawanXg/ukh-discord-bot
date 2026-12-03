module.exports = {
  apps: [{
    name: 'ukh-bot',
    script: 'reminder-bot.js',
    cwd: __dirname,
    autorestart: true,
    restart_delay: 10000,
    max_memory_restart: '200M',
    env: { NODE_ENV: 'production' },
  }],
};
