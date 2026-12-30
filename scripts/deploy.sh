#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Notification Gateway - Idempotent Production Deploy Script (KVM 2 / Ubuntu)
# Usage: ./scripts/deploy.sh [--skip-pull] [--skip-backup] [--no-cache]
# ==============================================================================

SKIP_PULL=false
SKIP_BACKUP=false
NO_CACHE=false

for arg in "$@"; do
  case "$arg" in
    --skip-pull) SKIP_PULL=true ;;
    --skip-backup) SKIP_BACKUP=true ;;
    --no-cache) NO_CACHE=true ;;
    -h|--help)
      echo "Usage: $0 [--skip-pull] [--skip-backup] [--no-cache]"
      exit 0
      ;;
    *)
      echo "[ERROR] Unknown argument: $arg" >&2
      exit 1
      ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "$PROJECT_ROOT"

if [[ "$SKIP_PULL" == "true" ]]; then
  echo "[0/4] Git pull dilewati (--skip-pull)."
elif [[ -d ".git" ]]; then
  echo "[0/4] Menarik pembaruan terbaru dari git (git pull --ff-only)..."
  git pull --ff-only
fi

echo "[1/4] Preflight checks in ${PROJECT_ROOT}..."

if [[ ! -f ".env" ]]; then
  echo "[ERROR] File .env tidak ditemukan di ${PROJECT_ROOT}. Salin dari .env.example terlebih dahulu." >&2
  exit 1
fi

# Baca nilai dari .env secara aman tanpa eksekusi shell
get_env_val() {
  local key="$1"
  local line
  line="$(grep -E "^${key}=" .env | tail -n 1 || true)"
  if [[ -z "$line" ]]; then
    echo ""
    return
  fi
  local val="${line#*=}"
  # Hapus tanda kutip pembungkus jika ada
  val="${val%\"}"
  val="${val#\"}"
  val="${val%\'}"
  val="${val#\'}"
  echo "$val"
}

REQUIRED_SECRETS=(
  "POSTGRES_PASSWORD"
  "REDIS_PASSWORD"
  "APP_ENCRYPTION_KEY"
  "ADMIN_SESSION_SECRET"
  "ADMIN_BASIC_PASS"
  "WAHA_API_KEY"
)

for secret_key in "${REQUIRED_SECRETS[@]}"; do
  secret_val="$(get_env_val "$secret_key")"
  if [[ -z "$secret_val" ]]; then
    echo "[ERROR] Secret wajib '${secret_key}' kosong atau belum diset di .env." >&2
    exit 1
  fi
  lower_val="$(printf '%s' "$secret_val" | tr '[:upper:]' '[:lower:]')"
  if [[ "$lower_val" == *"change_me"* || "$lower_val" == *"your_"* || "$lower_val" == *"replace_with"* ]]; then
    echo "[ERROR] Secret wajib '${secret_key}' masih berisi nilai placeholder." >&2
    exit 1
  fi
done

# Pastikan user saat ini dapat menjalankan docker secara langsung (tanpa sudo)
if ! docker info >/dev/null 2>&1; then
  echo "[ERROR] Docker daemon tidak dapat diakses oleh user '$(whoami)' (pastikan dijalankan sebagai user deploy dengan akses docker langsung)." >&2
  exit 1
fi

run_docker() {
  docker "$@"
}

dc() {
  run_docker compose -f docker-compose.yml -f docker-compose.prod.yml "$@"
}

# Cek sisa disk minimal 5 GB (5242880 KB)
AVAIL_KB="$(df -Pk "$PROJECT_ROOT" | awk 'NR==2 {print $4}')"
if [[ -z "$AVAIL_KB" || "$AVAIL_KB" -lt 5242880 ]]; then
  echo "[ERROR] Sisa ruang disk kurang dari 5 GB (tersedia: $((AVAIL_KB / 1024)) MB)." >&2
  exit 1
fi

# ------------------------------------------------------------------------------
echo "[2/4] Pre-deploy database backup..."
# ------------------------------------------------------------------------------
POSTGRES_RUNNING="$(run_docker ps --filter "name=^ngw-postgres$" --filter "status=running" -q || true)"

if [[ "$SKIP_BACKUP" == "true" ]]; then
  echo "[INFO] Backup dilewati (--skip-backup)."
elif [[ -n "$POSTGRES_RUNNING" ]]; then
  BACKUP_DIR="${BACKUP_DIR:-./backups}"
  mkdir -p "$BACKUP_DIR"

  PG_USER="$(get_env_val "POSTGRES_USER")"
  PG_DB="$(get_env_val "POSTGRES_DB")"
  PG_USER="${PG_USER:-notif_user}"
  PG_DB="${PG_DB:-notif_gateway}"

  TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
  BACKUP_FILE="${BACKUP_DIR}/pre-deploy-${TIMESTAMP}.sql.gz"
  echo "[INFO] Membuat backup PostgreSQL ke ${BACKUP_FILE}..."
  run_docker exec ngw-postgres pg_dump -U "$PG_USER" -d "$PG_DB" | gzip > "$BACKUP_FILE"

  # Simpan maksimal 7 backup terakhir
  idx=0
  while IFS= read -r old_file; do
    idx=$((idx + 1))
    if [[ "$idx" -gt 7 && -n "$old_file" ]]; then
      rm -f "$old_file"
    fi
  done < <(ls -1t "${BACKUP_DIR}"/pre-deploy-*.sql.gz 2>/dev/null || true)
else
  echo "[INFO] Container ngw-postgres belum berjalan (deploy perdana), backup dilewati."
fi

# ------------------------------------------------------------------------------
echo "[3/4] Building images, migrating database & starting stack..."
# ------------------------------------------------------------------------------
if [[ "$NO_CACHE" == "true" ]]; then
  dc build --no-cache
else
  dc build
fi

dc up -d postgres redis

echo "[INFO] Menunggu ngw-postgres dan ngw-redis berstatus healthy..."
for i in $(seq 1 30); do
  pg_health="$(run_docker inspect --format='{{.State.Health.Status}}' ngw-postgres 2>/dev/null || echo "starting")"
  rd_health="$(run_docker inspect --format='{{.State.Health.Status}}' ngw-redis 2>/dev/null || echo "starting")"
  if [[ "$pg_health" == "healthy" && "$rd_health" == "healthy" ]]; then
    break
  fi
  if [[ "$i" -eq 30 ]]; then
    echo "[ERROR] Timeout menunggu postgres/redis healthy (pg=${pg_health}, redis=${rd_health})." >&2
    exit 1
  fi
  sleep 2
done

echo "[INFO] Menjalankan migrasi Prisma (prisma migrate deploy)..."
dc run --rm --no-deps gateway-api npx prisma migrate deploy

echo "[INFO] Menjalankan seluruh stack produksi..."
dc up -d --remove-orphans

# ------------------------------------------------------------------------------
echo "[4/4] Healthcheck & post-deploy security audit..."
# ------------------------------------------------------------------------------
API_PORT="$(get_env_val "API_HOST_PORT")"
API_PORT="${API_PORT:-${API_HOST_PORT:-4100}}"
HEALTH_URL="http://127.0.0.1:${API_PORT}/health"

HEALTH_OK=false
for i in $(seq 1 30); do
  HTTP_CODE="$(curl -s -o /dev/null -w '%{http_code}' "$HEALTH_URL" || true)"
  if [[ "$HTTP_CODE" == "200" ]]; then
    HEALTH_OK=true
    break
  fi
  sleep 2
done

if [[ "$HEALTH_OK" != "true" ]]; then
  echo "[ERROR] Healthcheck gagal pada ${HEALTH_URL} setelah 60 detik." >&2
  echo "=== 50 baris log terakhir ngw-api ===" >&2
  run_docker logs --tail 50 ngw-api >&2 || true
  echo "=== 50 baris log terakhir ngw-worker ===" >&2
  run_docker logs --tail 50 ngw-worker >&2 || true
  exit 1
fi

echo ""
echo "=== Status Container ==="
dc ps

echo ""
echo "=== Penggunaan RAM Container ==="
run_docker stats --no-stream --format "table {{.Name}}\t{{.MemUsage}}\t{{.MemPerc}}" \
  ngw-api ngw-worker ngw-waha ngw-postgres ngw-redis 2>/dev/null || true

echo ""
echo "=== Audit Eksposur Port Host ==="
EXPOSED_PUBLIC="$(run_docker ps --filter "name=^ngw-" --format '{{.Names}} {{.Ports}}' | grep -E '0\.0\.0\.0:|:::' || true)"
if [[ -n "$EXPOSED_PUBLIC" ]]; then
  echo "[WARNING] Ditemukan port publik terbuka pada container ngw-*:" >&2
  echo "$EXPOSED_PUBLIC" >&2
  exit 1
fi
echo "[OK] Tidak ada port publik (0.0.0.0 / :::) yang terbuka pada container ngw-*."
echo "[DONE] Deploy Notification Gateway selesai (${HEALTH_URL} -> 200 OK)."
