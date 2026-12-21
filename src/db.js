const knex = require('knex');
const cfg = require('./config').db;
const mysql = cfg.client === 'mysql2';
const db = knex(mysql ? {
  client: 'mysql2',
  connection: { host: cfg.host, port: cfg.port, user: cfg.user, password: cfg.password, database: cfg.name,
    charset: 'utf8mb4', dateStrings: true, decimalNumbers: true, timezone: 'Z', ...(cfg.allowPublicKey ? { allowPublicKeyRetrieval: true } : {}) },
  pool: { min: 1, max: 10 },
} : {
  client: require('./sqliteClient'),
  connection: { filename: cfg.file },
  useNullAsDefault: true,
  pool: { min: 1, max: 1 },
});
db.isMysql = mysql;
module.exports = db;
