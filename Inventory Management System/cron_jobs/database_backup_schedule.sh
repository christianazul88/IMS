#!/bin/sh
# Installed privately on the VPS and invoked by its existing cron entry.
set -eu
stamp=$(TZ=Asia/Manila date '+%Y%m%d%H%M')
day=${stamp%????}
time=${stamp#????????}
if [ "$day" -ge 20261212 ] && [ "$time" = 0300 ]; then :; else exit 0; fi
printf 'Starting scheduled backup: %s\n' "$(TZ=Asia/Manila date '+%Y-%m-%d %H:%M:%S %z')"
exec /usr/bin/flock -n /var/lib/ims-daily-reports/database_backup.lock \
    /usr/bin/env IMS_REPORT_DIR=/var/lib/ims-daily-reports IMS_MYSQLDUMP=/opt/lampp/bin/mysqldump \
    /opt/lampp/bin/php '/opt/lampp/htdocs/IMS/Inventory Management System/cron_jobs/backup_database.php' --retention
