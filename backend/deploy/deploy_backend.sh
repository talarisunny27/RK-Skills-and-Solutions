#!/bin/bash
# Deploy a new backend jar on EC2 as the systemd service "rk-backend".
# Run on the server as ubuntu:   bash -s <jar-file-name>  < deploy_backend.sh
# The jar must already be uploaded to /home/ubuntu/rk-backend/releases/<jar-file-name>.
#
# Steps: pre-deploy DB backup -> credentials file (root-only) -> systemd unit -> switch app.jar symlink
#        -> stop the old hand-started process -> start service -> health check -> automatic rollback on failure.
set -euo pipefail

NEW_JAR="${1:?usage: deploy_backend.sh <jar-file-name>}"
APP_DIR=/home/ubuntu/rk-backend
RELEASES="$APP_DIR/releases"
LEGACY_JAR=/home/ubuntu/dashboard-backend-0.0.1-SNAPSHOT.jar
ENV_FILE=/etc/rk-backend.env
UNIT_FILE=/etc/systemd/system/rk-backend.service
HEALTH_URL="http://localhost:8080/api/v1/assessments/colleges"
TS=$(date -u +%F_%H%M%S)

test -f "$RELEASES/$NEW_JAR" || { echo "ERROR: $RELEASES/$NEW_JAR not found"; exit 1; }

echo "== 1. Pre-deploy backup of dashboard_db"
mkdir -p ~/db-backups
BACKUP=~/db-backups/dashboard_db_predeploy_$TS.dump
sudo -u postgres pg_dump -F c -d dashboard_db > "$BACKUP"
echo "   $(ls -lh "$BACKUP" | awk '{print $5, $9}')  tables: $(pg_restore -l "$BACKUP" | grep -c ' TABLE public ' || true)"
sha256sum "$BACKUP" | awk '{print "   sha256 " $1}'

echo "== 2. Credentials file $ENV_FILE (copied from the current production jar; values never printed)"
if ! sudo test -f "$ENV_FILE"; then
  SOURCE_JAR="$LEGACY_JAR"
  [ -f "$SOURCE_JAR" ] || { echo "ERROR: $SOURCE_JAR missing, cannot derive DB credentials"; exit 1; }
  TMP_ENV=$(mktemp)
  chmod 600 "$TMP_ENV"
  python3 -I - "$SOURCE_JAR" > "$TMP_ENV" <<'PY'
import sys, zipfile
text = zipfile.ZipFile(sys.argv[1]).read("BOOT-INF/classes/application.properties").decode()
props = {}
for line in text.splitlines():
    line = line.strip()
    if line and not line.startswith("#") and "=" in line:
        key, value = line.split("=", 1)
        props[key.strip()] = value.strip()
for env, key in (("DB_URL", "spring.datasource.url"),
                 ("DB_USERNAME", "spring.datasource.username"),
                 ("DB_PASSWORD", "spring.datasource.password")):
    print(f"{env}={props[key]}")
PY
  sudo install -o root -g root -m 600 "$TMP_ENV" "$ENV_FILE"
  rm -f "$TMP_ENV"
  echo "   created"
else
  echo "   already exists, kept"
fi
if ! sudo grep -q '^BACKEND_INTERNAL_KEY=' "$ENV_FILE"; then
  # Shared secret for /api/v1/programs/** (the Next.js server must send the same value as X-Internal-Key).
  KEY=$(openssl rand -base64 36 | tr '+/' '-_' | tr -d '\n=')
  sudo sh -c "tail -c1 '$ENV_FILE' | read -r _ || echo >> '$ENV_FILE'; echo 'BACKEND_INTERNAL_KEY=$KEY' >> '$ENV_FILE'"
  unset KEY
  echo "   generated BACKEND_INTERNAL_KEY (copy it to Amplify's environment variables)"
fi
sudo awk -F= '{ printf "   %s=<%d chars>\n", $1, length($0) - length($1) - 1 }' "$ENV_FILE"

echo "== 3. systemd unit $UNIT_FILE"
sudo tee "$UNIT_FILE" > /dev/null <<UNIT
[Unit]
Description=RK Skills dashboard backend (Spring Boot)
Wants=network-online.target
After=network-online.target postgresql.service

[Service]
Type=simple
User=ubuntu
WorkingDirectory=$APP_DIR
EnvironmentFile=$ENV_FILE
ExecStart=/usr/bin/java -jar $APP_DIR/app.jar
SuccessExitStatus=143
Restart=on-failure
RestartSec=10
TimeoutStopSec=30
StandardOutput=append:$APP_DIR/app.log
StandardError=append:$APP_DIR/app.log

[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable rk-backend.service >/dev/null 2>&1
echo "   installed and enabled (starts on boot)"

echo "== 4. Switch app.jar -> $NEW_JAR"
PREVIOUS_TARGET=""
[ -L "$APP_DIR/app.jar" ] && PREVIOUS_TARGET=$(readlink -f "$APP_DIR/app.jar")
ln -sfn "$RELEASES/$NEW_JAR" "$APP_DIR/app.jar"
echo "   previous: ${PREVIOUS_TARGET:-<none: first systemd deploy>}"

echo "== 5. Stop the old hand-started process (if any)"
LEGACY_PID=$(pgrep -f "java -jar dashboard-backend-0.0.1-SNAPSHOT.jar" || true)
if [ -n "$LEGACY_PID" ]; then
  kill -TERM $LEGACY_PID
  for _ in $(seq 1 30); do kill -0 $LEGACY_PID 2>/dev/null || break; sleep 1; done
  kill -0 $LEGACY_PID 2>/dev/null && { echo "   forcing stop"; kill -KILL $LEGACY_PID; }
  echo "   stopped pid $LEGACY_PID"
else
  echo "   none running"
fi

echo "== 6. (Re)start service and wait for health"
sudo systemctl restart rk-backend.service
HEALTHY=no
for i in $(seq 1 90); do
  code=$(curl -s -o /dev/null -w '%{http_code}' "$HEALTH_URL" || true)
  if [ "$code" = "200" ]; then HEALTHY=yes; echo "   healthy after ${i}s"; break; fi
  systemctl is-failed --quiet rk-backend.service && break
  sleep 1
done

if [ "$HEALTHY" != "yes" ]; then
  echo "!! New version is NOT healthy. Last log lines:"
  tail -n 40 "$APP_DIR/app.log" | grep -E "ERROR|Caused by|FATAL|Exception" | tail -n 10 || true
  echo "!! Rolling back"
  sudo systemctl stop rk-backend.service || true
  if [ -n "$PREVIOUS_TARGET" ] && [ -f "$PREVIOUS_TARGET" ]; then
    ln -sfn "$PREVIOUS_TARGET" "$APP_DIR/app.jar"
    sudo systemctl start rk-backend.service
    echo "   restored previous release under systemd"
  else
    sudo systemctl disable rk-backend.service >/dev/null 2>&1 || true
    cd /home/ubuntu && setsid nohup java -jar "$LEGACY_JAR" >> /home/ubuntu/app.log 2>&1 < /dev/null &
    echo "   restarted the legacy jar the old way"
  fi
  exit 1
fi

echo "== 7. Status"
systemctl --no-pager --lines=0 status rk-backend.service | sed -n '1,4p'
echo "   tables: $(sudo -u postgres psql -At -d dashboard_db -c "select string_agg(tablename, ', ' order by tablename) from pg_tables where schemaname = 'public'")"
echo "DEPLOY OK"
