const session = require('express-session');
const db = require('../db');
class KnexStore extends session.Store {
  constructor() { super(); setInterval(() => db('sessions').where('expires', '<', Date.now()).del().catch(() => {}), 30 * 60e3).unref(); }
  get(sid, cb) { db('sessions').where({ sid }).first().then((r) => cb(null, r && r.expires > Date.now() ? JSON.parse(r.sess) : null), cb); }
  set(sid, sess, cb) {
    const expires = sess.cookie && sess.cookie.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + 864e5 * 14;
    const row = { sess: JSON.stringify(sess), expires };
    db('sessions').where({ sid }).update(row).then((n) => (n ? null : db('sessions').insert({ sid, ...row }))).then(() => cb(null), cb);
  }
  destroy(sid, cb) { db('sessions').where({ sid }).del().then(() => cb(null), cb); }
  touch(sid, sess, cb) { db('sessions').where({ sid }).update({ expires: new Date(sess.cookie.expires).getTime() }).then(() => cb(null), cb); }
}
module.exports = KnexStore;
