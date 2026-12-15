# Runs inside `odoo shell -d odoo`: creates the WMS locations and products in Odoo, an API key for the integration user,
# and prints the ids as one JSON line for the app's database. Safe to re-run (finds existing records).
import json

Location = env["stock.location"]
Product = env["product.product"]
parent = env.ref("stock.stock_location_stock")          # WH/Stock
locs = {}
for code, name in [("lon-wh", "LON"), ("man-wh", "MAN"), ("nl-3pl", "NL3PL")]:
    rec = Location.search([("name", "=", name), ("location_id", "=", parent.id)], limit=1) or Location.create(
        {"name": name, "location_id": parent.id, "usage": "internal"})
    locs[code] = rec.id
prods = {}
for sku, title in [("MUG-BLK", "Stoneware mug, black"), ("MUG-WHT", "Stoneware mug, white"), ("KETTLE-1", "Gooseneck kettle"),
                   ("BEANS-1KG", "Coffee beans 1 kg"), ("GRINDER", "Burr grinder")]:
    rec = Product.search([("default_code", "=", sku)], limit=1) or Product.create(
        {"name": title, "default_code": sku, "type": "consu", "is_storable": True})
    prods[sku] = rec.id
admin = env.ref("base.user_admin")
key = env["res.users.apikeys"].with_user(admin).sudo()._generate("rpc", "wms-integration", False)
env.cr.commit()
print("WMS_ODOO " + json.dumps({"locations": locs, "products": prods, "api_key": key}))
