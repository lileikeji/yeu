#!/bin/bash
# CDN 预热：把当前 release 的静态资源逐个从边缘拉一遍，让 CDN 立刻持有副本。
#
# 背景：源站出口只有 3Mbps，未预热的 /_nuxt/* 第一次访问必须回源，
# 打开一个页面要拉十几个 chunk，开场瞬间会把出口打满（2026-11-14 初赛前实测）。
# 预热后 chunk 走边缘，源站只需要扛 HTML 与 /api。
#
# 用法（本机）：
#   DEPLOY_SERVER=root@<host> SSH_KEY=~/.ssh/key bash scripts/warm-cdn.sh
# 用法（服务器上，直接扫本地 release 目录）：
#   bash scripts/warm-cdn.sh --release-dir /data/yeu/releases/<id>
#
# 可选环境变量：
#   BASE_URL            默认 https://yx.huiliyill.cn
#   CONCURRENCY         并发数，默认 16
#   MIN_HIT_RATE        边缘命中率下限（百分比），默认 95，低于此值退出码 1
#   REMOTE_RELEASE_DIR  远端 release 入口，默认 /data/yeu/current
set -euo pipefail

BASE_URL="${BASE_URL:-https://yx.huiliyill.cn}"
CONCURRENCY="${CONCURRENCY:-16}"
MIN_HIT_RATE="${MIN_HIT_RATE:-95}"
REMOTE_RELEASE_DIR="${REMOTE_RELEASE_DIR:-/data/yeu/current}"
RELEASE_DIR=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --release-dir) RELEASE_DIR="${2:-}"; shift 2 ;;
    --base-url) BASE_URL="${2:-}"; shift 2 ;;
    --concurrency) CONCURRENCY="${2:-}"; shift 2 ;;
    --min-hit-rate) MIN_HIT_RATE="${2:-}"; shift 2 ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "未知参数：$1" >&2; exit 2 ;;
  esac
done

# Git Bash 里的 /c/Users/... 与 Windows 版 ssh 不兼容，统一换成 C:/...
if [[ "${SSH_KEY:-}" == /[a-zA-Z]/* ]]; then
  SSH_KEY="$(printf %s "$SSH_KEY" | sed -E 's#^/([a-zA-Z])/#\U\1:/#')"
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT
LIST="$TMP_DIR/assets.txt"
FIRST="$TMP_DIR/warm.txt"
SECOND="$TMP_DIR/verify.txt"

list_static() {
  find _nuxt -type f
  find . -maxdepth 1 -type f ! -name 'lakeside.html' | sed 's#^\./##'
  local dir=campus-3d/v8 cdn file
  [[ -f "$dir/index.html" ]] || return 0
  local objects=(
    assets/aerial55.bin
    assets/atlas.texture
    assets/fold29.texture
    assets/grade.bin
    assets/interior.bin
    assets/lake55.bin
    assets/landscape.bin
    assets/outside.bin
    assets/radar.webp
    assets/road29.texture
    assets/street43.bin
    assets/survey28.texture
    landmarks/admin_center.glb.gz
    landmarks/basketball_compact.glb.gz
    landmarks/basketball_school.glb.gz
    landmarks/basketball_slate.glb.gz
    landmarks/basketball_south.glb.gz
    landmarks/bay_dorm_east.glb.gz
    landmarks/beiyuan_canteen_stairs.glb.gz
    landmarks/bike_shed_106.glb.gz
    landmarks/bike_shed_67.glb.gz
    landmarks/bike_shed_75.glb.gz
    landmarks/bike_shed_82.glb.gz
    landmarks/bike_shed_90.glb.gz
    landmarks/bike_shed_98.glb.gz
    landmarks/campus_crosswalks.glb.gz
    landmarks/campus_gate.glb.gz
    landmarks/campus_parking_fleet.glb.gz
    landmarks/campus_street_furniture.glb.gz
    landmarks/ceremonial_garden.glb.gz
    landmarks/changan_hall.glb.gz
    landmarks/changan_roof_windows_antennas.glb.gz
    landmarks/changchun_hall.glb.gz
    landmarks/chuangye_junction_stairs.glb.gz
    landmarks/court_29_30_walk.glb.gz
    landmarks/cross_campus_road_005_mid.glb.gz
    landmarks/cross_campus_road_005_north.glb.gz
    landmarks/cross_campus_road_005_south.glb.gz
    landmarks/dorm_bay.glb.gz
    landmarks/dorm_new_68.glb.gz
    landmarks/dorm_new_70.glb.gz
    landmarks/dorm_old_court_43.glb.gz
    landmarks/dorm_old_court_52.glb.gz
    landmarks/dorm_old_court_slope.glb.gz
    landmarks/dorm_old_river.glb.gz
    landmarks/east_beam_bridge.glb.gz
    landmarks/east_block_court.glb.gz
    landmarks/east_block_gable.glb.gz
    landmarks/east_block_garden.glb.gz
    landmarks/east_block_ridge.glb.gz
    landmarks/east_block_tall.glb.gz
    landmarks/east_block_terrace.glb.gz
    landmarks/east_block_veranda.glb.gz
    landmarks/east_canteen.glb.gz
    landmarks/east_river_dorm_paths.glb.gz
    landmarks/east_waterfront_road_029.glb.gz
    landmarks/faculty_tower.glb.gz
    landmarks/flag_plaza_terraces.glb.gz
    landmarks/football_seven.glb.gz
    landmarks/foundation_stadium.glb.gz
    landmarks/gate_15.glb.gz
    landmarks/girls_bay_courts.glb.gz
    landmarks/girls_dorm_gatehouse.glb.gz
    landmarks/gonghe_arc_wing_plaza.glb.gz
    landmarks/gonghe_hall.glb.gz
    landmarks/gonghe_playground_stairs_gallery.glb.gz
    landmarks/gonghe_trackside_apron.glb.gz
    landmarks/gonghe_west_wall_road.glb.gz
    landmarks/hechang_bridge_stairs.glb.gz
    landmarks/hechang_glazed_lobby.glb.gz
    landmarks/hechang_junction_dropoff.glb.gz
    landmarks/hechang_north.glb.gz
    landmarks/hechang_parking_lanes.glb.gz
    landmarks/hillside_archway_pavilions.glb.gz
    landmarks/info_center.glb.gz
    landmarks/info_center_lintel_steps.glb.gz
    landmarks/jilong_eaves_beasts.glb.gz
    landmarks/jilong_hall.glb.gz
    landmarks/jilong_inner_windows_piers.glb.gz
    landmarks/jilong_plaza_and_alleys.glb.gz
    landmarks/jilong_roof_ridges_balustrade.glb.gz
    landmarks/jilong_upper_road_corner.glb.gz
    landmarks/lakeside_annex.glb.gz
    landmarks/lakeside_forecourt.glb.gz
    landmarks/lakeside_road_018.glb.gz
    landmarks/lakeside_semicircle_plaza.glb.gz
    landmarks/lakeside_theater.glb.gz
    landmarks/library.glb.gz
    landmarks/library_central_road_surface.glb.gz
    landmarks/library_entry_stones.glb.gz
    landmarks/library_parterre.glb.gz
    landmarks/living_court_canopy.glb.gz
    landmarks/main_hall_entry_stones.glb.gz
    landmarks/main_plaza_bougainvillea.glb.gz
    landmarks/memorial_octagon_pavilion.glb.gz
    landmarks/nanyang_arc_track_details.glb.gz
    landmarks/nanyang_hall.glb.gz
    landmarks/new_campus_lane_walk_junction.glb.gz
    landmarks/new_campus_south_lane_034.glb.gz
    landmarks/new_campus_west_road_001.glb.gz
    landmarks/new_lakefront_boulevard.glb.gz
    landmarks/new_street_26_2f.glb.gz
    landmarks/new_street_37_2f.glb.gz
    landmarks/new_street_49_2f.glb.gz
    landmarks/new_street_50_4f.glb.gz
    landmarks/new_street_56_2f.glb.gz
    landmarks/new_street_60_2f.glb.gz
    landmarks/new_street_70_2f.glb.gz
    landmarks/new_street_70_3f.glb.gz
    landmarks/new_street_70_4f.glb.gz
    landmarks/north_canteen.glb.gz
    landmarks/north_track_battered_wall.glb.gz
    landmarks/north_track_field.glb.gz
    landmarks/north_track_wall_coping_shrubs.glb.gz
    landmarks/old_admin.glb.gz
    landmarks/old_campus_main_road_021.glb.gz
    landmarks/old_campus_main_road_023.glb.gz
    landmarks/old_core_granite_walk.glb.gz
    landmarks/old_dorm_east.glb.gz
    landmarks/old_dorm_waterside.glb.gz
    landmarks/old_faculty_tower.glb.gz
    landmarks/old_hechang_trefoil.glb.gz
    landmarks/old_lakeside_drive.glb.gz
    landmarks/old_library.glb.gz
    landmarks/old_street_1_1.glb.gz
    landmarks/old_street_1_2.glb.gz
    landmarks/old_street_2_1.glb.gz
    landmarks/old_street_3_1.glb.gz
    landmarks/old_street_4_1.glb.gz
    landmarks/old_street_4_2.glb.gz
    landmarks/old_street_shops_arcades.glb.gz
    landmarks/old_street_south.glb.gz
    landmarks/old_track_apron_sandpits.glb.gz
    landmarks/outer_hillside_road.glb.gz
    landmarks/puzhao_admin_apron.glb.gz
    landmarks/puzhao_auditorium.glb.gz
    landmarks/puzhao_bridge.glb.gz
    landmarks/puzhao_courtyard.glb.gz
    landmarks/puzhao_courtyard_garden_mep.glb.gz
    landmarks/puzhao_entry_stones.glb.gz
    landmarks/rainbow_bridge.glb.gz
    landmarks/residence_coaches.glb.gz
    landmarks/river_pavilion.glb.gz
    landmarks/roadshow_hall.glb.gz
    landmarks/roadshow_recycling_hydrant.glb.gz
    landmarks/roadshow_roadside_hedge.glb.gz
    landmarks/school_blue_annex.glb.gz
    landmarks/school_blue_gym.glb.gz
    landmarks/school_court_gallery.glb.gz
    landmarks/school_court_wing.glb.gz
    landmarks/school_fence.glb.gz
    landmarks/school_grove.glb.gz
    landmarks/school_lake_42.glb.gz
    landmarks/school_lake_48.glb.gz
    landmarks/school_lake_56.glb.gz
    landmarks/school_lake_white.glb.gz
    landmarks/school_red_roof.glb.gz
    landmarks/school_red_sidehall.glb.gz
    landmarks/school_south_court_east.glb.gz
    landmarks/school_south_court_gallery.glb.gz
    landmarks/school_south_court_west.glb.gz
    landmarks/school_track.glb.gz
    landmarks/school_trefoil_hall.glb.gz
    landmarks/school_twin_long.glb.gz
    landmarks/school_twin_north.glb.gz
    landmarks/school_twin_short.glb.gz
    landmarks/school_twin_south.glb.gz
    landmarks/security_office.glb.gz
    landmarks/shunan_bend_stairs_wall.glb.gz
    landmarks/shunan_hall.glb.gz
    landmarks/south_bank_dorm.glb.gz
    landmarks/south_bank_track.glb.gz
    landmarks/south_gate_curbs_markings_walls.glb.gz
    landmarks/south_gate_palm_refined.glb.gz
    landmarks/south_gate_purple_shrubs.glb.gz
    landmarks/south_gate_turnstile.glb.gz
    landmarks/south_rear_5f.glb.gz
    landmarks/south_stadium_bench_board.glb.gz
    landmarks/south_street_6f.glb.gz
    landmarks/south_street_7f.glb.gz
    landmarks/south_uphill_fork_detail.glb.gz
    landmarks/sports_center.glb.gz
    landmarks/stadium_stands.glb.gz
    landmarks/staff_turnover_dorm.glb.gz
    landmarks/stand_top_curb_grates.glb.gz
    landmarks/stand_top_nanyang_gutter.glb.gz
    landmarks/student_bus_apron_infill.glb.gz
    landmarks/student_street_slope_junction.glb.gz
    landmarks/student_street_south_roads.glb.gz
    landmarks/third_zone_signpost_slope.glb.gz
    landmarks/west_bay_a.glb.gz
    landmarks/west_bay_c.glb.gz
    landmarks/west_bay_causeway.glb.gz
    landmarks/west_bay_levee_path.glb.gz
    landmarks/west_canteen.glb.gz
    landmarks/west_canteen_gate16_island.glb.gz
    landmarks/west_gate_street_paving.glb.gz
    landmarks/west_living_lane_036.glb.gz
    landmarks/west_pond_walk.glb.gz
    landmarks/west_reservoir_walk.glb.gz
    landmarks/west_strip_157.glb.gz
    landmarks/west_strip_61.glb.gz
    landmarks/west_strip_80.glb.gz
    landmarks/west_strip_86.glb.gz
    landmarks/x304_bridge_and_abutments.glb.gz
    landmarks/xiangxian_hall.glb.gz
    landmarks/xiangxian_road_bridge.glb.gz
    landmarks/yangen_embankment_tree_belt.glb.gz
    landmarks/yangen_lake_embankment.glb.gz
    landmarks/yangen_lake_railings.glb.gz
    landmarks/yangen_pavilion.glb.gz
    landmarks/yangen_plinth_courts.glb.gz
    landmarks/yangen_roof_ac_unit.glb.gz
    landmarks/yangen_roof_mep_waterproof.glb.gz
    landmarks/yangen_stadium_side_wings.glb.gz
    landmarks/yangguang_mangu_wings.glb.gz
    landmarks/yongan_hall.glb.gz
    landmarks/yongfu_hall.glb.gz
    landmarks/yongkang_steps_court_edge.glb.gz
    landmarks/zechuan_center.glb.gz
    landmarks/zechuan_double_column_portico.glb.gz
    landmarks/zechuan_entry_stones.glb.gz
    landmarks/zechuan_lake_pavilion.glb.gz
    landmarks/zechuan_overlook.glb.gz
    landmarks/zechuan_roof_machine_house.glb.gz
    south/lights.json
    south/south.glb.gz
  )
  cdn="$(grep -oE 'https://cdn\.huiliyill\.cn/campus-3d/v8r[0-9]+' "$dir/index.html" | sort -u)"
  [[ "$cdn" == 'https://cdn.huiliyill.cn/campus-3d/v8r102' ]] || { echo '校园资源版本与 v8r102 不匹配' >&2; return 1; }
  for file in "${objects[@]}"; do
    [[ -s "$dir/$file" ]] || { echo "缺少 v8r102 分包 $file" >&2; return 1; }
    printf '%s/%s\n' "$cdn" "$file"
  done
  grep -oE 'lakeside\.html\?v=[0-9]+-r[0-9]+' "$dir/index.html"
  grep -oE 'lakeside/campus\.webp\?v=[0-9]+-r[0-9]+' lakeside.html
  printf '%s/south/south.js?v=%s-%.12s\n' "$dir" "${cdn##*/}" "$(sha256sum "$dir/south/south.js")"
}

list_local() {
  local root="$1/.output/public"
  [[ -d "$root" ]] || { echo "找不到静态资源目录：$root" >&2; exit 2; }
  cd "$root"
  list_static | sort -u
}

list_remote() {
  : "${DEPLOY_SERVER:?缺少 DEPLOY_SERVER，或改用 --release-dir 在服务器上直接跑}"
  : "${SSH_KEY:?缺少 SSH_KEY}"
  local script
  script=$(declare -f list_static; cat <<'REMOTE'
R=$(readlink -f "$1")
cd "$R/.output/public" || exit 3
list_static | sort -u
REMOTE
)
  printf '%s' "$script" | base64 | tr -d '\n' |
    ssh -i "$SSH_KEY" -o StrictHostKeyChecking=no "$DEPLOY_SERVER" \
      "base64 -d > /tmp/yeu-warm-list.sh && bash /tmp/yeu-warm-list.sh '$REMOTE_RELEASE_DIR' && rm -f /tmp/yeu-warm-list.sh"
}

echo "==> [1/3] 收集当前 release 的静态资源"
if [[ -n "$RELEASE_DIR" ]]; then
  list_local "$RELEASE_DIR" > "$LIST"
else
  list_remote > "$LIST"
fi

# 这些是源站主动 no-store 的（Service Worker 与爬虫约定），预热没有意义。
grep -Ev '^(robots\.txt|site\.webmanifest|sw-[^/]*\.js)$' "$LIST" > "$LIST.tmp" && mv "$LIST.tmp" "$LIST"
TOTAL="$(wc -l < "$LIST" | tr -d ' ')"
echo "    待预热 $TOTAL 个 URL（已排除 no-store 的 robots/sw/manifest）"
sed -i "\|^https://cdn\.huiliyill\.cn/campus-3d/|!s|^|$BASE_URL/|" "$LIST"

warm_one() {
  local path="$1" code
  # 用 if ! 而不是 || echo：curl 有时先打印 http_code 再非零退出，拼起来会变成 200000。
  if ! code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 "$path" 2>/dev/null)"; then
    code=000
  fi
  if [[ "$code" != 2* ]]; then
    if ! code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 "$path" 2>/dev/null)"; then
      code=000
    fi
  fi
  printf '%s %s\n' "$code" "$path"
}
export -f warm_one
export BASE_URL

echo "==> [2/3] 边缘拉取（并发 $CONCURRENCY）"
START_TS=$(date +%s)
xargs -r -P "$CONCURRENCY" -I{} bash -c 'warm_one "$@"' _ {} < "$LIST" > "$FIRST"
COST=$(( $(date +%s) - START_TS ))
OK="$(awk '$1 == 200' "$FIRST" | wc -l | tr -d ' ')"
BAD="$(awk '$1 != 200' "$FIRST" | wc -l | tr -d ' ')"
echo "    ${COST}s 内完成：200=$OK，非 200=$BAD"
if [[ "$BAD" != "0" ]]; then
  echo "    非 200 明细："
  awk '$1 != 200' "$FIRST" | head -10 | sed 's/^/      /'
fi

echo "==> [3/3] 复核边缘命中率（下限 ${MIN_HIT_RATE}%）"
verify_one() {
  local path="$1" head
  head="$(curl -s -o /dev/null -D - --max-time 30 "$path" | tr -d '\r')"
  if grep -qi 'X-Cache-Lookup: Cache Hit' <<<"$head"; then
    printf 'HIT %s\n' "$path"
  elif grep -qi '^Cache-Control:.*no-store' <<<"$head"; then
    # 源站主动 no-store 的（robots、校验 txt、SW 等），本来就不该进 CDN。
    printf 'SKIP %s\n' "$path"
  else
    printf 'MISS %s\n' "$path"
  fi
}
export -f verify_one
export BASE_URL
xargs -r -P "$CONCURRENCY" -I{} bash -c 'verify_one "$@"' _ {} < "$LIST" > "$SECOND"

HIT="$(grep -c '^HIT' "$SECOND" || true)"
MISS="$(grep -c '^MISS' "$SECOND" || true)"
SKIP="$(grep -c '^SKIP' "$SECOND" || true)"
TOTAL_CHECK=$((HIT + MISS))
RATE=$(( TOTAL_CHECK > 0 ? HIT * 100 / TOTAL_CHECK : 0 ))
echo "    命中 $HIT / $TOTAL_CHECK（${RATE}%），另有 $SKIP 个源站 no-store 不参与统计"
if [[ "$MISS" != "0" ]]; then
  echo "    仍为 MISS 的前 10 条（首次回源，可重跑一次）："
  grep '^MISS' "$SECOND" | head -10 | awk '{print "      " $2}'
fi

if [[ "$RATE" -lt "$MIN_HIT_RATE" ]]; then
  echo "    命中率低于 ${MIN_HIT_RATE}%，预热未达标" >&2
  exit 1
fi
echo "==> 预热完成：$BASE_URL"
