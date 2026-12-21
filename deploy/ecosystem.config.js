module.exports = { apps: [{ name: 'books-junction', script: 'server.js', instances: 1, max_memory_restart: '600M', env: { NODE_ENV: 'production' } }] };
