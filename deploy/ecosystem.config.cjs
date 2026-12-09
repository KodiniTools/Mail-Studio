const path = require('node:path');

module.exports = {
  apps: [
    {
      name: 'mail-studio',
      cwd: path.join(__dirname, '..', 'server'),
      script: 'dist/index.js',
      // Genau eine Instanz: Sitzungs-Sperren, IMAP-Verbindungen und der
      // Microsoft-Anmeldestatus liegen im Arbeitsspeicher dieses Prozesses.
      instances: 1,
      exec_mode: 'fork',
      max_memory_restart: '400M',
      env: { NODE_ENV: 'production' },
      time: true,
    },
  ],
};
