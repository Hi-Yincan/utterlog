#!/usr/bin/env bash
set -Eeuo pipefail

# Linux 双用户回归。只在隔离测试环境运行，Git、runuser 和目录移动都使用真实命令。
[ "$EUID" -eq 0 ] && [ "$(uname -s)" = Linux ] || { echo 'Requires an isolated Linux root environment.' >&2; exit 2; }
umask 022
export LC_ALL=C
project="$(cd "$(dirname "$0")/.." && pwd)"
scratch="$(mktemp -d)"
trap 'rm -rf -- "$scratch"' EXIT
chmod 755 "$scratch"
origin="$scratch/origin"
site="$scratch/site"
export UTTERLOG_INSTALL_DIR="$site" UTTERLOG_SERVICE_USER=nobody
export UTTERLOG_UPDATE_LOG="$scratch/upgrade.log" UTTERLOG_HEALTH_ATTEMPTS=1
export UTTERLOG_BUN_BIN="$scratch/bin/bun" UTTERLOG_SERVICE=utterlog-test
export UTTERLOG_UPDATE_REQUEST_FILE="$site/.runtime/update.request" UTTERLOG_UPDATE_LOCK="$site/.runtime/update.lock"
export UTTERLOG_UPDATE_RESULT_FILE="$site/.runtime/last-update.result" UTTERLOG_RELEASE_COMMIT_FILE="$site/.runtime/release.commit"
export PATH="$scratch/bin:/usr/sbin:/usr/bin:/sbin:/bin"
mkdir -p "$scratch/bin"
cat > "$scratch/bin/systemctl" <<'EOF'
#!/bin/bash
set -eu
[ "$2" = utterlog-test ]
echo "$1 $(git rev-parse HEAD)" >> "$UTTERLOG_INSTALL_DIR/.runtime/services"
EOF
cat > "$scratch/bin/bun" <<'EOF'
#!/bin/bash
set -eu
if [ "$1" = --version ]; then echo test; exit; fi
[ "$(id -un)" = nobody ]
[ ! -w "$UTTERLOG_INSTALL_DIR" ]
case "$1 $2" in
  'install --frozen-lockfile') touch installed ;;
  'run verify')
    test -f installed
    for dir in node_modules app/start/node_modules app/admin/node_modules app/start/dist app/admin/dist; do
      mkdir -p "$dir"
      cp version "$dir/version"
    done
    mkdir -p app/admin/dist/author/assets
    echo Reader-aabbccdd.js > app/admin/dist/author/current-assets.txt
    echo new > app/admin/dist/author/assets/Reader-aabbccdd.js
    # 只让暂存区的第三个目录无法移出，触发真实的 mv 权限错误。
    if [ -f "$UTTERLOG_INSTALL_DIR/.runtime/reject-switch" ]; then chmod 555 app/admin; fi ;;
  *) exit 2 ;;
esac
EOF
chmod +x "$scratch/bin/"*

git init -q -b personal "$origin"
git -C "$origin" config user.name Test
git -C "$origin" config user.email test@example.invalid
mkdir -p "$origin"/{scripts,app/start,app/admin}
echo '{}' > "$origin/package.json"
echo old > "$origin/bun.lock"
touch "$origin"/app/{start,admin}/package.json
cat > "$origin/scripts/check-host.sh" <<'EOF'
set -eu
test "$(cat .runtime/release.commit)" = "$3"
test "$(git rev-parse HEAD)" = "$3"
cmp version node_modules/version
if [ -f .runtime/reject-new ] && grep -qx new version; then exit 1; fi
EOF
echo old > "$origin/version"
git -C "$origin" add .
git -C "$origin" commit -qm old
git clone -q "$origin" "$site"
cp "$project/scripts/author-assets.sh" "$origin/scripts/author-assets.sh"
git -C "$origin" add scripts/author-assets.sh
echo new > "$origin/version"
echo new > "$origin/bun.lock"
echo '{}' > "$origin/app/start/package.json"
git -C "$origin" commit -qam new
old="$(git -C "$site" rev-parse HEAD)"
new="$(git -C "$origin" rev-parse HEAD)"

cd "$site"
chmod 755 .
mkdir -p .runtime uploads content backups
echo "$old" > .runtime/release.commit
echo PORT=9260 > .env
chmod 640 .env
for dir in uploads content backups; do echo keep > "$dir/sentinel"; done
dirs=(node_modules app/start/node_modules app/admin/node_modules app/start/dist app/admin/dist)
for dir in "${dirs[@]}"; do
  mkdir -p "$dir"
  cp version "$dir/version"
done
mkdir -p app/admin/dist/author/assets
echo Reader-11223344.js > app/admin/dist/author/current-assets.txt
echo old > app/admin/dist/author/assets/Reader-11223344.js
echo obsolete > app/admin/dist/author/assets/Reader-99887766.js
chown -R nobody .runtime node_modules app package.json bun.lock
protected_paths=(. .git .env uploads content backups uploads/sentinel content/sentinel backups/sentinel)
protected="$(stat -c '%u:%g:%a' "${protected_paths[@]}")"

verify_release() {
  local rev="$1" state="$2" dir
  test "$(git rev-parse HEAD)" = "$rev"
  test "$(cat .runtime/release.commit)" = "$rev"
  grep -qx "result=$state" .runtime/last-update.result
  test "$(stat -c '%u:%g:%a' "${protected_paths[@]}")" = "$protected"
  grep -qx 'PORT=9260' .env
  test "$(stat -c %U bun.lock)" = nobody
  test "$(stat -c %U app/start/package.json)" = nobody
  grep -qx old app/admin/dist/author/assets/Reader-11223344.js
  if [ "$rev" = "$new" ]; then
    grep -qx new app/admin/dist/author/assets/Reader-aabbccdd.js
    test ! -e app/admin/dist/author/assets/Reader-99887766.js
    test "$(stat -c %U app/admin/dist/author/assets/Reader-11223344.js)" = nobody
  else
    test ! -e app/admin/dist/author/assets/Reader-aabbccdd.js
  fi
  for dir in uploads content backups; do grep -qx keep "$dir/sentinel"; done
  for dir in "${dirs[@]}"; do
    cmp version "$dir/version"
    test "$(stat -c %U "$dir")" = nobody
  done
}

# 在移走部分产物后中断，已切换和未切换的目录都应恢复旧版。
touch .runtime/reject-switch
if bash "$project/scripts/update-bun.sh" --runtime; then echo 'Expected a partial switch.' >&2; exit 1; fi
grep -q '/app/admin/node_modules.*Permission denied' "$UTTERLOG_UPDATE_LOG"
verify_release "$old" rolled_back
rm .runtime/reject-switch

# 先确认确实启动过新版，再检查回滚，不能把切换前的权限失败当成成功回退。
touch .runtime/reject-new
if bash "$project/scripts/update-bun.sh" --runtime; then echo 'Expected health check failure.' >&2; exit 1; fi
grep -Fx "start $new" .runtime/services
verify_release "$old" rolled_back
rm .runtime/reject-new

bash "$project/scripts/update-bun.sh" --runtime
verify_release "$new" updated
for dir in "${dirs[@]}"; do grep -qx old .runtime/previous.*/"$dir/version"; done

events="$(cat .runtime/services)"
bash "$project/scripts/update-bun.sh" --runtime
verify_release "$new" up_to_date
test "$(cat .runtime/services)" = "$events"
echo 'PASS: protected install directory, partial switch, health rollback, update and no-op'
