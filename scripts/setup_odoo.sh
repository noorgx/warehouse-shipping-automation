#!/usr/bin/env bash
# Create the Odoo database with Inventory, run the bootstrap, store the ids in the WMS database, restart app + workers
# with the API key, then push current stock to Odoo.
set -euo pipefail
cd "$(dirname "$0")/.."
export MSYS_NO_PATHCONV=1
docker compose --profile odoo up -d odoo
docker compose --profile odoo run --rm --no-deps odoo odoo -d odoo -i stock --stop-after-init --db_host postgres --db_user odoo --db_password odoo-local-only 2>&1 | tail -2
out=$(docker compose --profile odoo run --rm --no-deps -T odoo sh -c 'odoo shell -d odoo --db_host postgres --db_user odoo --db_password odoo-local-only --no-http < /bootstrap.py' 2>/dev/null | grep '^WMS_ODOO ' | cut -d' ' -f2-)
py=python3; "$py" -c "" 2>/dev/null || py=python   # python3 on Linux; on Windows python3 can be a store stub
echo "$out" | "$py" -c "
import json, sys, subprocess
d = json.load(sys.stdin)
sql = ''.join(f\"update locations set odoo_location_id = {v} where id = '{k}';\" for k, v in d['locations'].items())
sql += ''.join(f\"update skus set odoo_product_id = {v} where sku = '{k}';\" for k, v in d['products'].items())
subprocess.run(['docker', 'compose', 'exec', '-T', 'postgres', 'psql', '-U', 'wms', '-q', '-c', sql], check=True)
open('.odoo-key', 'w').write(d['api_key'])
print('odoo ids stored; api key in .odoo-key')"
ODOO_API_KEY=$(cat .odoo-key) docker compose --profile odoo up -d --wait app worker
docker compose --profile odoo restart odoo >/dev/null
curl -sf --retry 30 --retry-all-errors --retry-delay 2 -o /dev/null http://localhost:8069/web/login && echo "odoo ready"
