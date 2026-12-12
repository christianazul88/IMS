[CmdletBinding()]
param([string]$PrivateDir = 'C:\xampp\IMS-private\IMS-Database-Download')
$ErrorActionPreference = 'Stop'
$phpPath = Join-Path (Split-Path -Parent $PSScriptRoot) 'download.php'
$phpBytes = [IO.File]::ReadAllBytes($phpPath)
$php64 = [Convert]::ToBase64String($phpBytes)
$phpHash = (Get-FileHash -LiteralPath $phpPath -Algorithm SHA256).Hash.ToLowerInvariant()
$tokenHash = (Get-Content -LiteralPath (Join-Path $PrivateDir 'token.sha256') -Raw).Trim()
$publicKey = (Get-Content -LiteralPath (Join-Path $PrivateDir 'client_ed25519.pub') -Raw).Trim()
if ($tokenHash -notmatch '^[a-f0-9]{64}$' -or $publicKey -notmatch '^ssh-ed25519 [A-Za-z0-9+/=]+ ims-db-download-[a-f0-9]+$') { throw 'Invalid credential provisioning material.' }
$authorizedKey = 'restrict,port-forwarding,permitopen="127.0.0.1:80",command="/bin/false" ' + $publicKey
$template = @'
bash <<'IMS_DOWNLOAD_DEPLOY_END'
set -eu
umask 077
web=/opt/lampp/htdocs/IMS/ims-database-download
private=/opt/lampp/var/ims-database-download
if test "$(id -u)" -ne 0; then echo 'Root access required'; exit 1; fi
if test -e "$web" || test -e "$private"; then echo 'A download installation already exists; no changes made'; exit 1; fi
test -f '/opt/lampp/htdocs/IMS/Inventory Management System/cron_jobs/backup_database.php'
grep -q 'local-only' '/opt/lampp/htdocs/IMS/Inventory Management System/cron_jobs/backup_database.php'
sudo -u daemon test -r /opt/lampp/htdocs/IMS/.env
id daemon >/dev/null
mkdir -p /root/.ssh
touch /root/.ssh/authorized_keys
if grep -Fq '@@PUB@@' /root/.ssh/authorized_keys; then echo 'Download key already exists; no changes made'; exit 1; fi
tmp=$(mktemp /tmp/ims-download-php.XXXXXXXX)
trap 'rm -f "$tmp"' EXIT
printf '%s' '@@PHP@@' | base64 -d > "$tmp"
printf '%s  %s\n' '@@PHPHASH@@' "$tmp" | sha256sum -c - >/dev/null
/opt/lampp/bin/php -l "$tmp" 2>/dev/null
install -d -o root -g root -m 0755 "$web"
install -o root -g root -m 0644 "$tmp" "$web/download.php"
install -d -o daemon -g daemon -m 0700 "$private"
printf '%s\n' '@@TOKENHASH@@' > "$private/token.sha256"
chown root:daemon "$private/token.sha256"
chmod 0640 "$private/token.sha256"
printf '%s\n' '@@KEY@@' >> /root/.ssh/authorized_keys
sudo -u daemon test -r "$private/token.sha256"
sudo -u daemon test -w "$private"
code=$(curl -sS -o /dev/null -w '%{http_code}' http://127.0.0.1/ims-database-download/download.php)
if test "$code" = 200; then :; else echo "Unexpected localhost response: $code"; exit 1; fi
code=$(curl -sS -X POST -o /dev/null -w '%{http_code}' http://127.0.0.1/ims-database-download/download.php)
if test "$code" = 401; then :; else echo "Unexpected unauthenticated response: $code"; exit 1; fi
echo 'IMS_DOWNLOAD_DEPLOYED: endpoint and restricted tunnel key installed; unauthenticated requests rejected.'
IMS_DOWNLOAD_DEPLOY_END
'@
$script = $template.Replace('@@PHP@@', $php64).Replace('@@PHPHASH@@', $phpHash).Replace('@@TOKENHASH@@', $tokenHash).Replace('@@KEY@@', $authorizedKey).Replace('@@PUB@@', $publicKey)
$out = Join-Path $PrivateDir 'deploy-server.sh'
[IO.File]::WriteAllText($out, $script, (New-Object Text.UTF8Encoding($false)))
Write-Output "Prepared VPS deployment script: $out"
