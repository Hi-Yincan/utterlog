#!/usr/bin/env bash
# Utterlog public API smoke test — run against BASE_URL
#
# The target must be given explicitly. The old default (127.0.0.1:9260) is the
# *production* instance on the host, and this script writes access logs — so a
# bare `bash scripts/api-smoke-test.sh` was polluting the live statistics with
# synthetic hits. No default: name the target you mean.
set -uo pipefail

BASE="${1:-${UTTERLOG_SMOKE_BASE_URL:-}}"
BASE="${BASE%/}"
if [ -z "$BASE" ]; then
  printf '%s\n' '用法: bash scripts/api-smoke-test.sh <BASE_URL>' >&2
  printf '%s\n' '  必须显式给出目标地址 —— 默认值会打到生产实例并写入访问日志。' >&2
  printf '%s\n' '  示例（本地测试实例）: bash scripts/api-smoke-test.sh http://127.0.0.1:9262' >&2
  exit 2
fi
PASS=0
FAIL=0
SKIP=0
AUTH=0
declare -a FAILURES=()

log() { printf '%s\n' "$*"; }

# Validate HTTP status and media type together. A 200 HTML fallback is not a
# successful JSON call. Omit the response body from failure reports.
probe() {
  local kind="$1" method="$2" path="$3" expect="$4" url="${BASE}$3"
  local result code media ok=0
  local -a args=() codes=()
  if [[ "$method" != GET && "$method" != HEAD ]]; then
    args=(-H 'content-type: application/json' -d '{}')
  fi
  result=$(curl -sS --max-time 20 -o /dev/null -w '%{http_code} %{content_type}' \
    -X "$method" ${args[@]+"${args[@]}"} "$url" 2>/dev/null) || result='000 unavailable'
  code="${result%% *}"
  media="${result#* }"
  IFS=',' read -ra codes <<< "$expect"
  for c in "${codes[@]}"; do
    [[ "$code" == "$c" ]] && ok=1 && break
  done
  if [[ ( "$path" == /api/v1/* || "$path" == /api-docs/openapi.json ) && "$code" != 204 ]]; then
    if [[ "$path" == /api/v1/feed ]]; then
      [[ "$media" == application/rss+xml* ]] || ok=0
    else
      [[ "$media" == application/json* ]] || ok=0
    fi
  fi
  if [[ $ok -eq 0 ]]; then
    ((FAIL++)) || true
    FAILURES+=("$method $path :: got $code $media, expected $expect with matching media type")
    printf '  \033[31mFAIL\033[0m %3s %s\n' "$code" "$path"
  elif [[ "$kind" == auth ]]; then
    ((AUTH++)) || true
    printf '  \033[33mAUTH\033[0m %3s %s\n' "$code" "$path"
  else
    ((PASS++)) || true
    printf '  \033[32mOK\033[0m %3s %s\n' "$code" "$path"
  fi
}

check() { probe public "$1" "$2" "${3:-200}"; }
check_auth() { probe auth "$1" "$2" "${3:-401,403}"; }

json_field() {
  python3 -c "import sys,json; d=json.load(sys.stdin); $1" 2>/dev/null || echo ""
}

log "=== Utterlog API smoke test ==="
log "BASE: $BASE"
log ""

# Bootstrap sample IDs
POSTS=$(curl -sS --max-time 20 "${BASE}/api/v1/posts?per_page=1" 2>/dev/null || echo '{}')
POST_ID=$(printf '%s' "$POSTS" | json_field "rows=d.get('data',[]); print(rows[0]['id'] if rows else 1)")
POST_SLUG=$(printf '%s' "$POSTS" | json_field "rows=d.get('data',[]); import urllib.parse; print(urllib.parse.quote(rows[0].get('slug') or '',safe='') if rows else '')")
DISPLAY_ID=$(printf '%s' "$POSTS" | json_field "rows=d.get('data',[]); print(rows[0].get('display_id','') if rows else '')")

CATS=$(curl -sS "${BASE}/api/v1/categories" 2>/dev/null || echo '{}')
CAT_ID=$(printf '%s' "$CATS" | json_field "rows=d.get('data',[]); print(rows[0]['id'] if rows else 1)")

TAGS=$(curl -sS "${BASE}/api/v1/tags" 2>/dev/null || echo '{}')
TAG_ID=$(printf '%s' "$TAGS" | json_field "rows=d.get('data',[]); print(rows[0]['id'] if rows else 1)")

log "Sample IDs: post=$POST_ID slug=$POST_SLUG display=$DISPLAY_ID cat=$CAT_ID tag=$TAG_ID"
log ""
log "--- Health & Install ---"
check GET /api/v1/health
check GET /api/v1/install/status
check GET /api/v1/setup/status

log ""
log "--- Public content ---"
check GET /api/v1/options
check GET /api/v1/owner
check GET /api/v1/archive/stats
check GET /api/v1/posts
check GET "/api/v1/posts/${POST_ID}"
check GET "/api/v1/posts/${POST_ID}/navigation"
check GET "/api/v1/posts/${POST_ID}/comments"
check GET "/api/v1/posts/${POST_ID}/episodes"
[[ -n "$POST_SLUG" ]] && check GET "/api/v1/posts/slug/${POST_SLUG}"
[[ -n "$DISPLAY_ID" ]] && check GET "/api/v1/posts/by-display-id/${DISPLAY_ID}"
check GET /api/v1/categories
check GET "/api/v1/categories/${CAT_ID}"
check GET /api/v1/tags
check GET "/api/v1/tags/${TAG_ID}"
check GET "/api/v1/comments?post_id=${POST_ID}&status=approved&per_page=5"
check GET /api/v1/search?q=test
check GET /api/v1/feed
check GET /api/v1/footprints
check GET /api/v1/online
check GET /api/v1/visitor/geo
check GET /api/v1/visitor/weather
check GET /api/v1/public/albums
check GET /api/v1/moments/recent-tags
check GET /api/v1/captcha/challenge
check GET /api/v1/captcha/image 200,400
check GET /api/v1/i18n/locales
check GET /api/v1/i18n/current
check GET /api/v1/i18n/zh-CN
check GET /api/v1/system/status
check GET /api/v1/social/feed-timeline
check GET /api/v1/social/feed-stats
# Incomplete coordinates must not reach a billable map provider.
check GET "/api/v1/location/reverse?lat=39.9" 400
check GET "/api/v1/location/reverse?lat=91&lng=0" 400

log ""
log "--- Generic content tables ---"
for t in moments music movies books games videos goods links playlists albums; do
  check GET "/api/v1/${t}"
done

log ""
log "--- SEO / static ---"
check GET /robots.txt
check GET /sitemap.xml
# Publication of these files is optional in the site settings.
check GET /llms.txt 200,404
check GET /llms-full.txt 200,404
check GET /api-docs
check GET /api-docs/openapi.json

log ""
log "--- Track & misc POST (public) ---"
check POST /api/v1/track 200,400,204
check POST /api/v1/track/duration 200,400,204
# Missing inputs exercise validation without depending on third-party services.
check GET /api/v1/music/search 400
check GET /api/v1/auth/passkey/available
check GET /api/v1/rss/parse 400
check POST /api/v1/passport/identify 200,400
check POST /api/v1/links/apply 400,422

log ""
log "--- Admin-only sample (expect 401) ---"
check POST /api/v1/auth/login 400,401,422
check POST /api/v1/auth/refresh 400,401,422
check_auth GET /api/v1/auth/me
check_auth GET /api/v1/profile
check_auth GET /api/v1/admin/stats
check_auth GET /api/v1/media
check_auth GET /api/v1/themes
check_auth GET /api/v1/plugins
check_auth GET /api/v1/backup/list
check_auth GET /api/v1/ai/providers
check_auth GET /api/v1/admin/options
check_auth GET /api/v1/notifications
check_auth GET /api/v1/analytics
check_auth POST /api/v1/posts
check_auth GET /api/v1/admin/footprints
check_auth GET /api/v1/admin/system/version
check_auth GET /api/v1/admin/ai-comments
check_auth GET /api/v1/admin/sync/wordpress/sites
check_auth GET /api/v1/ai/logs
check_auth GET /api/v1/ai/batch-status
check_auth GET /api/v1/comments/pending-count
check_auth POST /api/v1/albums
check_auth POST /api/v1/import/wordpress
check_auth GET /api/v1/ai/stats
check POST /api/v1/auth/forgot-password 200,400,422
# Do not fall through to a successful HTML page when only POST is supported.
probe method GET /api/v1/import/wordpress 405

log ""
log "--- Data integrity checks ---"
AUTHOR=$(curl -sS "${BASE}/api/v1/posts/${POST_ID}" | json_field "p=d.get('data',{}).get('author') or {}; print(p.get('nickname',''))")
if [[ -n "$AUTHOR" && "$AUTHOR" != "None" ]]; then
  ((PASS++)) || true
  log "  OK post author present"
else
  ((FAIL++)) || true
  FAILURES+=("post author missing on /api/v1/posts/${POST_ID}")
  log "  FAIL post author missing"
fi

CC=$(curl -sS "${BASE}/api/v1/comments?post_id=${POST_ID}&status=approved&per_page=1" | json_field "rows=d['data']; assert d['success'] is True and isinstance(rows,list); print(len(rows))")
if [[ "$CC" =~ ^[0-9]+$ ]]; then
  ((PASS++)) || true
  log "  OK comments list returns data (count sample: $CC)"
else
  ((FAIL++)) || true
  FAILURES+=("comments list broken")
  log "  FAIL comments list broken"
fi

CACHE=$(curl -sSI --max-time 20 "${BASE}/api/v1/system/status" | grep -i '^cache-control:' | tr -d '\r' || true)
if echo "$CACHE" | grep -qi 'no-store\|no-cache'; then
  ((PASS++)) || true
  log "  OK API cache-control: $CACHE"
else
  ((FAIL++)) || true
  FAILURES+=("API missing no-store: $CACHE")
  log "  FAIL API cache-control bad: $CACHE"
fi

log ""
log "=== Summary ==="
log "PASS: $PASS  FAIL: $FAIL  AUTH_OK: $AUTH  SKIP: $SKIP"
if [[ ${#FAILURES[@]} -gt 0 ]]; then
  log ""
  log "Failures:"
  for f in "${FAILURES[@]}"; do log "  - $f"; done
  exit 1
fi
exit 0
