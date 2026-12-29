#!/usr/bin/env bash
# 既有编辑页可能在更新后才第一次打开预览或设备授权。
# 只操作作者构建的带指纹资源。复制不会覆盖新版本，清理不会碰当前版。
set -euo pipefail
source_dir="${1:?需要当前作者网页目录}"
target_dir="${2:-}"
inventory="$source_dir/current-assets.txt"
assets="$source_dir/assets"
[ -f "$inventory" ] && [ ! -L "$inventory" ] && [ -s "$inventory" ] || exit 0
[ -d "$assets" ] && [ ! -L "$assets" ] && [ ! -L "$source_dir" ] || exit 0
if [ -n "$target_dir" ]; then
  [ -d "$target_dir/assets" ] && [ ! -L "$target_dir/assets" ] && [ ! -L "$target_dir" ] || exit 0
fi

# 不把服务账号可写的清单当成路径或命令。先完整验证再处理文件。
safe_asset='^[a-zA-Z0-9_-]+-[a-zA-Z0-9_-]{6,}\.(js|css)$'
files=()
while IFS= read -r file || [ -n "$file" ]; do
  [[ $file =~ $safe_asset ]] || exit 0
  files+=("$file")
done < "$inventory"
[ "${#files[@]}" -gt 0 ] || exit 0

if [ -n "$target_dir" ]; then
  # 一键升级在停服前向空白暂存构建补齐上一版。压缩副本可选。
  for name in "${files[@]}"; do
    for ext in '' .br .gz; do
      from="$assets/$name$ext"
      to="$target_dir/assets/$name$ext"
      if [ -f "$from" ] && [ ! -L "$from" ] && [ ! -e "$to" ] && [ ! -L "$to" ]; then
        cp -n "$from" "$to"
      fi
    done
  done
else
  # rsync 在更新前运行，随后 protect 旧资源。即使上次发布已过去多天，
  # 正在使用的这一版仍须保留。只处理更早且已超过三天的构建文件。
  while IFS= read -r -d '' path; do
    file="${path##*/}"
    case "$file" in *.br|*.gz) file="${file%.*}" ;; esac
    [[ $file =~ $safe_asset ]] || continue
    for active in "${files[@]}"; do
      [ "$file" != "$active" ] || continue 2
    done
    rm -f -- "$path"
  done < <(find "$assets" -maxdepth 1 -type f -mtime +3 -print0)
fi
