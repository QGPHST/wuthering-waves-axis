/* ============================================================
 * uiohook-isolated N-API 导出（生产与测试变体共用同一源文件）
 * 生产导出：start / stop / handoff / buildInfo
 * 测试变体额外导出（ISO_TEST_VARIANT）：push / snapshot / snapshotAll /
 *   tickets / setNextStartFailure / setDispatchDelay
 * 生产构建不包含任何合成事件入口、测试运行器或逐票明细导出。
 * ============================================================ */
#include "isolated_core.h"
#include "napi_helpers.h"
#include "build_id.h"

extern void iso_test_set_next_start_failure(int flag);

static napi_value StartFn(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_valuetype t = napi_undefined;
  const char* err = NULL;
  iso_gen* g;
  napi_value out;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  if (argc < 1) NAPI_THROW(env, "ISO_ARGS", "start(callback)", NULL);
  napi_typeof(env, argv[0], &t);
  if (t != napi_function) NAPI_THROW(env, "ISO_ARGS", "callback must be a function", NULL);
  g = iso_create_and_start(env, argv[0], &err);
  if (!g) NAPI_THROW(env, "ISO_START_FAILED", err ? err : "start failed", NULL);
  napi_create_double(env, (double)g->gen, &out);
  return out;
}

static napi_value StopFn(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  double gen_id = 0;
  iso_gen* g;
  const char* reason = NULL;
  int ok;
  napi_value out, v;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  napi_create_object(env, &out);
  if (argc < 1) {
    napi_get_boolean(env, false, &v); napi_set_named_property(env, out, "ok", v);
    napi_create_string_utf8(env, "bad_args", NAPI_AUTO_LENGTH, &v); napi_set_named_property(env, out, "reason", v);
    return out;
  }
  napi_get_value_double(env, argv[0], &gen_id);
  g = iso_find(gen_id);
  ok = iso_stop(g, &reason);
  napi_get_boolean(env, ok == 1, &v); napi_set_named_property(env, out, "ok", v);
  if (!ok) {
    napi_create_string_utf8(env, reason ? reason : "stop_failed", NAPI_AUTO_LENGTH, &v);
    napi_set_named_property(env, out, "reason", v);
  }
  return out;
}

static napi_value HandoffFn(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  double gen_id = 0, fence;
  iso_gen* g;
  napi_value out;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  if (argc < 1) { napi_create_double(env, -1, &out); return out; }
  napi_get_value_double(env, argv[0], &gen_id);
  g = iso_find(gen_id);
  fence = g ? iso_handoff(g) : -1;
  napi_create_double(env, fence, &out);
  return out;
}

static napi_value BuildInfoFn(napi_env env, napi_callback_info info) {
  napi_value obj, v;
  (void)info;
  napi_create_object(env, &obj);
  napi_create_string_utf8(env, "wwaxis-uiohook-isolated", NAPI_AUTO_LENGTH, &v);
  napi_set_named_property(env, obj, "schema", v);
  napi_create_int32(env, 2, &v);
  napi_set_named_property(env, obj, "api", v);
  napi_create_string_utf8(env, ISO_BUILD_SOURCE_HASH, NAPI_AUTO_LENGTH, &v);
  napi_set_named_property(env, obj, "sourceHash", v);
  napi_create_string_utf8(env, ISO_VARIANT_NAME, NAPI_AUTO_LENGTH, &v);
  napi_set_named_property(env, obj, "variant", v);
  return obj;
}

#ifdef ISO_TEST_VARIANT
static napi_value PushFn(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2];
  double gen_id = 0;
  int32_t n = 0;
  iso_gen* g;
  napi_value out, v;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  napi_create_object(env, &out);
  if (argc < 2) { napi_get_boolean(env, false, &v); napi_set_named_property(env, out, "ok", v); return out; }
  napi_get_value_double(env, argv[0], &gen_id);
  napi_get_value_int32(env, argv[1], &n);
  g = iso_find(gen_id);
  if (!g || n < 0) { napi_get_boolean(env, false, &v); napi_set_named_property(env, out, "ok", v); return out; }
  if (n > 100000) n = 100000;
  iso_worker_push(g, (LONG64)n);
  napi_get_boolean(env, true, &v); napi_set_named_property(env, out, "ok", v);
  napi_create_double(env, (double)n, &v); napi_set_named_property(env, out, "pushed", v);
  return out;
}

static napi_value SnapshotFn(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  double gen_id = 0;
  iso_gen* g;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  if (argc < 1) return iso_make_snapshot(env, iso_current());
  napi_get_value_double(env, argv[0], &gen_id);
  g = iso_find(gen_id);
  return iso_make_snapshot(env, g);
}

static napi_value SnapshotAllFn(napi_env env, napi_callback_info info) {
  (void)info;
  return iso_make_all_snapshots(env);
}

static napi_value TicketsFn(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  double gen_id = 0;
  iso_gen* g;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  if (argc < 1) return iso_make_tickets(env, NULL);
  napi_get_value_double(env, argv[0], &gen_id);
  g = iso_find(gen_id);
  return iso_make_tickets(env, g);
}

static napi_value SetNextStartFailureFn(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  bool flag = false;
  napi_value out;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  if (argc >= 1) napi_get_value_bool(env, argv[0], &flag);
  iso_test_set_next_start_failure(flag ? 1 : 0);
  napi_get_undefined(env, &out);
  return out;
}

static napi_value SetDispatchDelayFn(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2];
  double gen_id = 0;
  int32_t ms = 0;
  iso_gen* g;
  napi_value out;
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  if (argc >= 2) {
    napi_get_value_double(env, argv[0], &gen_id);
    napi_get_value_int32(env, argv[1], &ms);
    g = iso_find(gen_id);
    if (g && ms >= 0) g->worker.dispatch_delay_ms = ms > 5000 ? 5000 : ms;
  }
  napi_get_undefined(env, &out);
  return out;
}
#endif

static void env_cleanup(void* arg) {
  (void)arg;
  iso_cleanup_all();
}

NAPI_MODULE_INIT() {
  napi_status status;
  napi_value fn;
#define EXPORT_FN(name, cfn) do { \
    status = napi_create_function(env, NULL, 0, cfn, NULL, &fn); \
    NAPI_FATAL_IF_FAILED(status, "NAPI_MODULE_INIT", "napi_create_function"); \
    status = napi_set_named_property(env, exports, name, fn); \
    NAPI_FATAL_IF_FAILED(status, "NAPI_MODULE_INIT", "napi_set_named_property"); \
  } while (0)
  EXPORT_FN("start", StartFn);
  EXPORT_FN("stop", StopFn);
  EXPORT_FN("handoff", HandoffFn);
  EXPORT_FN("buildInfo", BuildInfoFn);
#ifdef ISO_TEST_VARIANT
  EXPORT_FN("push", PushFn);
  EXPORT_FN("snapshot", SnapshotFn);
  EXPORT_FN("snapshotAll", SnapshotAllFn);
  EXPORT_FN("tickets", TicketsFn);
  EXPORT_FN("setNextStartFailure", SetNextStartFailureFn);
  EXPORT_FN("setDispatchDelay", SetDispatchDelayFn);
#endif
#undef EXPORT_FN
  status = napi_add_env_cleanup_hook(env, env_cleanup, NULL);
  NAPI_FATAL_IF_FAILED(status, "NAPI_MODULE_INIT", "napi_add_env_cleanup_hook");
  return exports;
}
