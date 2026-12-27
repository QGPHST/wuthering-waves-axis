/* WWAxis S7 · 云函数入口
 * POST /v1/shares       创建分享码
 * GET  /v1/shares/:code 读取分享
 * Timer                 过期清理（支付宝云 cron 6 位）
 * ============================================================ */

'use strict';

const App = require('./lib/app');

exports.main = async (event, context) => {
  const db = uniCloud.database();
  if (App.isTimerEvent(event) && !event.httpMethod && event.TriggerName === 'shareCleanup') {
    const result = await App.runTimer(db);
    if (!result.ok) throw Error('Scheduled cleanup failed');
    await db.collection('rate_limits').where({ key: 'config:RATE_SALT' }).update({
      last_cleanup_ms: Date.now(), last_cleared: result.cleared,
      last_removed: result.removed, last_limits: result.limitsRemoved
    });
    return result;
  }
  return App.handleHttp(db, event, context);
};
