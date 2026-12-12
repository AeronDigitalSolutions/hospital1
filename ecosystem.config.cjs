// PM2 process file for a VPS without Docker. Run from the repository root:
//   pm2 startOrReload ecosystem.config.cjs && pm2 save
// The API reads ./.env from the repository root (searched upwards from its cwd).
module.exports = {
  apps: [
    {
      name: 'chikitsaalye-api',
      cwd: __dirname,
      script: 'apps/api/dist/index.js',
      // Sessions, users and audit data live in PostgreSQL, so several workers are safe.
      instances: 2,
      exec_mode: 'cluster',
      max_memory_restart: '600M',
      kill_timeout: 15000,
      env: {
        NODE_ENV: 'production',
        PORT: 4000,
        HOST: '127.0.0.1',
        TRUST_PROXY_HOPS: 1,
      },
    },
    {
      name: 'chikitsaalye-web',
      cwd: `${__dirname}/apps/web`,
      script: 'node_modules/next/dist/bin/next',
      args: 'start -p 3000 -H 127.0.0.1',
      instances: 1,
      exec_mode: 'fork',
      max_memory_restart: '600M',
      env: {
        NODE_ENV: 'production',
        PORT: 3000,
      },
    },
  ],
};
