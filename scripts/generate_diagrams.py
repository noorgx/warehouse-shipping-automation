"""Writes docs/diagrams/architecture.drawio (9 pages). Run: python scripts/generate_diagrams.py
Export: draw.io -x -f png -p <page, from 1> -o docs/diagrams/<n>.png docs/diagrams/architecture.drawio
"""

import pathlib
from xml.sax.saxutils import escape

OUT = pathlib.Path(__file__).resolve().parent.parent / "docs" / "diagrams" / "architecture.drawio"

# One color meaning on every page
OURS = "#1971C2"  # built in this repo
EXT = "#E8590C"  # outside systems and people's tools
DATA = "#2B8A3E"  # data stores, queues, caches
INFRA = "#495057"  # hosting, CI, network
RED = "#C92A2A"  # failure path
GREY = "#868E96"
FILL = {OURS: "#E7F5FF", EXT: "#FFF4E6", DATA: "#EBFBEE", INFRA: "#F1F3F5", RED: "#FFF5F5"}

# AWS architecture icon colors (official categories)
AWS_COMPUTE = "#ED7100"
AWS_DB = "#C925D1"
AWS_STORAGE = "#7AA116"
AWS_NET = "#8C4FFF"
AWS_SEC = "#DD344C"
AWS_MGMT = "#E7157B"
AWS_APP = "#E7157B"


class Page:
    def __init__(self, key, name, w=1500, h=900):
        self.key, self.name, self.w, self.h = key, name, w, h
        self.cells, self.n = [], 1

    def id(self):
        self.n += 1
        return f"{self.key}{self.n}"

    def add(self, style, value="", x=0, y=0, w=120, h=60, parent="1", edge=False, src=None, tgt=None, points=None):
        cid = self.id()
        a = f'id="{cid}" value="{escape(value, {chr(34): "&quot;"})}" style="{style}" parent="{parent}"'
        if edge:
            a += ' edge="1"' + (f' source="{src}"' if src else "") + (f' target="{tgt}"' if tgt else "")
            pts = ""
            if points:
                pts = '<Array as="points">' + "".join(f'<mxPoint x="{px}" y="{py}"/>' for px, py in points) + "</Array>"
            geo = f'<mxGeometry relative="1" as="geometry">{pts}</mxGeometry>'
        else:
            a += ' vertex="1"'
            geo = f'<mxGeometry x="{x}" y="{y}" width="{w}" height="{h}" as="geometry"/>'
        self.cells.append(f"<mxCell {a}>{geo}</mxCell>")
        return cid

    def title(self, text, sub=""):
        self.add("text;html=1;fontSize=20;fontStyle=1;align=left;verticalAlign=middle;", text, 40, 16, 1000, 32)
        if sub:
            self.add("text;html=1;fontSize=12;fontColor=#495057;align=left;verticalAlign=middle;", sub, 40, 46, 1300, 22)

    def box(self, label, x, y, w, h, color, bold=False, size=12):
        return self.add(
            f"rounded=1;arcSize=8;html=1;whiteSpace=wrap;fillColor={FILL.get(color, '#FFFFFF')};strokeColor={color};"
            f"strokeWidth=1.5;fontSize={size};{'fontStyle=1;' if bold else ''}",
            label, x, y, w, h,
        )

    def db(self, label, x, y, w=120, h=74, color=DATA):
        return self.add(
            f"shape=cylinder3;boundedLbl=1;backgroundOutline=1;size=10;html=1;whiteSpace=wrap;fillColor={FILL[color]};"
            f"strokeColor={color};strokeWidth=1.5;fontSize=11;",
            label, x, y, w, h,
        )

    def queue(self, label, x, y, w=150, h=48):
        return self.add(
            f"shape=mxgraph.basic.layered_rect;dx=8;html=1;whiteSpace=wrap;fillColor={FILL[DATA]};strokeColor={DATA};"
            "strokeWidth=1.5;fontSize=11;",
            label, x, y, w, h,
        )

    def redis(self, label, x, y, size=54):
        # Official Redis logo shape from the draw.io "mscae" / "cisco" set is not stable; use the AWS ElastiCache icon.
        return self.aws("elasticache_for_redis", label, x, y, AWS_DB, size)

    def group(self, label, x, y, w, h, color, dashed=True):
        return self.add(
            f"rounded=1;arcSize=3;html=1;fillColor=none;{'dashed=1;' if dashed else ''}strokeColor={color};strokeWidth=2;"
            f"verticalAlign=top;align=left;spacingLeft=10;spacingTop=4;fontStyle=1;fontColor={color};fontSize=12;",
            label, x, y, w, h,
        )

    def aws_group(self, kind, label, x, y, w, h, stroke, dashed=False):
        icons = {"cloud": "group_aws_cloud_alt", "region": "group_region", "vpc": "group_vpc2",
                 "public": "group_security_group", "private": "group_security_group", "az": None}
        icon = icons.get(kind)
        style = (
            f"points=[];outlineConnect=0;html=1;whiteSpace=wrap;fontSize=12;fontStyle=1;container=1;collapsible=0;"
            f"recursiveResize=0;shape=mxgraph.aws4.group;grIcon=mxgraph.aws4.{icon};strokeColor={stroke};fillColor=none;"
            f"verticalAlign=top;align=left;spacingLeft=30;fontColor={stroke};{'dashed=1;' if dashed else 'dashed=0;'}"
            if icon else
            f"rounded=0;html=1;fillColor=none;dashed=1;strokeColor={stroke};verticalAlign=top;align=center;fontColor={stroke};fontSize=12;fontStyle=1;"
        )
        return self.add(style, label, x, y, w, h)

    def aws(self, res, label, x, y, color, size=54):
        return self.add(
            f"sketch=0;outlineConnect=0;fontColor=#232F3E;gradientColor=none;fillColor={color};strokeColor=#ffffff;dashed=0;"
            f"verticalLabelPosition=bottom;verticalAlign=top;align=center;html=1;fontSize=11;fontStyle=0;aspect=fixed;"
            f"shape=mxgraph.aws4.resourceIcon;resIcon=mxgraph.aws4.{res};labelBackgroundColor=#FFFFFF;",
            label, x, y, size, size,
        )

    def person(self, label, x, y):
        return self.add(
            "shape=umlActor;verticalLabelPosition=bottom;verticalAlign=top;html=1;outlineConnect=0;fontSize=12;"
            "strokeColor=#343A40;fillColor=#FFFFFF;",
            label, x, y, 30, 56,
        )

    def arrow(self, s, t, label="", color=GREY, dashed=False, points=None, both=False):
        return self.add(
            f"edgeStyle=orthogonalEdgeStyle;rounded=1;html=1;endArrow=block;endFill=1;strokeColor={color};strokeWidth=1.5;"
            f"fontSize=10;labelBackgroundColor=#FFFFFF;{'dashed=1;' if dashed else ''}{'startArrow=block;startFill=1;' if both else ''}",
            label, edge=True, src=s, tgt=t, points=points,
        )

    def line(self, s, t, label=""):
        return self.add(f"endArrow=none;html=1;strokeColor={GREY};fontSize=10;labelBackgroundColor=#FFFFFF;", label, edge=True, src=s, tgt=t)

    def text(self, label, x, y, w=300, h=24, size=11, bold=False, color="#212529", align="left"):
        return self.add(
            f"text;html=1;whiteSpace=wrap;align={align};verticalAlign=middle;fontSize={size};fontColor={color};"
            f"{'fontStyle=1;' if bold else ''}",
            label, x, y, w, h,
        )

    def legend(self, x, y):
        self.text("Legend", x, y, 120, 20, 12, True)
        for i, (c, t) in enumerate([(OURS, "Built in this repo"), (EXT, "Outside system / user tool"),
                                    (DATA, "Data store / queue / cache"), (INFRA, "Hosting / CI / network"),
                                    (RED, "Failure path")]):
            self.add(f"rounded=1;html=1;fillColor={FILL[c]};strokeColor={c};strokeWidth=1.5;", "", x, y + 26 + i * 22, 16, 14)
            self.text(t, x + 24, y + 21 + i * 22, 190, 22, 11)

    def table(self, title, fields, x, y, color=DATA, w=240):
        h = 26 + 16 * len(fields)
        cid = self.add(
            f"swimlane;fontStyle=1;startSize=26;fillColor={FILL.get(color, '#fff')};strokeColor={color};html=1;fontSize=12;",
            title, x, y, w, h,
        )
        self.add("text;html=1;align=left;verticalAlign=top;spacingLeft=6;fontSize=10;whiteSpace=wrap;",
                 "<br>".join(fields), 0, 26, w, h - 26, parent=cid)
        return cid

    def az(self, path, label, x, y, size=50):
        return self.add(
            f"image;aspect=fixed;html=1;points=[];align=center;fontSize=11;image=img/lib/azure2/{path}.svg;"
            "verticalLabelPosition=bottom;verticalAlign=top;labelBackgroundColor=#FFFFFF;",
            label, x, y, size, size,
        )

    def phone(self, label, x, y, color=OURS):
        return self.add(
            f"shape=mxgraph.android.phone2;strokeWidth=2;html=1;fillColor={FILL[color]};strokeColor={color};"
            "verticalLabelPosition=bottom;verticalAlign=top;fontSize=11;whiteSpace=wrap;",
            label, x, y, 50, 90,
        )

    def state(self, label, x, y, color=OURS, w=150, h=50):
        return self.add(
            f"rounded=1;arcSize=30;html=1;whiteSpace=wrap;fillColor={FILL[color]};strokeColor={color};fontSize=11;",
            label, x, y, w, h,
        )

    def dot(self, x, y):
        return self.add("ellipse;html=1;fillColor=#212529;strokeColor=none;", "", x, y, 20, 20)

    def xml(self):
        edges = [c for c in self.cells if 'edge="1"' in c]
        others = [c for c in self.cells if 'edge="1"' not in c]
        body = '<mxCell id="0"/><mxCell id="1" parent="0"/>' + "".join(edges + others)
        return (
            f'<diagram id="{self.key}" name="{escape(self.name)}"><mxGraphModel dx="{self.w}" dy="{self.h}" grid="1" gridSize="10" '
            f'guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="{self.w}" '
            f'pageHeight="{self.h}" math="0" shadow="0"><root>{body}</root></mxGraphModel></diagram>'
        )


pages = []


def msg(p, xs, a, b, label, y, color="#212529"):
    p.add(f"endArrow=block;endFill=1;html=1;strokeColor={color};fontSize=10;labelBackgroundColor=#FFFFFF;fontColor={color};", label, edge=True)
    p.cells[-1] = p.cells[-1].replace('<mxGeometry relative="1" as="geometry"></mxGeometry>',
        f'<mxGeometry relative="1" as="geometry"><mxPoint x="{xs[a]}" y="{y}" as="sourcePoint"/><mxPoint x="{xs[b]}" y="{y}" as="targetPoint"/></mxGeometry>')


def lifelines(p, cols, top=90, gap=270, x0=60, height=780):
    xs = []
    for i, (n, c) in enumerate(cols):
        x = x0 + i * gap
        xs.append(x + 90)
        p.box(f"<b>{n}</b>", x, top, 180, 40, c)
        p.add(f"line;strokeWidth=1;direction=south;html=1;dashed=1;strokeColor={GREY};", "", x + 89, top + 40, 2, height)
    return xs


# ---------- 1. Context ----------
p = Page("ctx", "1 System context", 1450, 720)
p.title("System context (C4 level 1)", "Fulfilment back office for a Shopify store with two warehouses and a 3PL")
cust = p.person("Customer", 60, 160)
ops = p.person("Warehouse team", 60, 430)
sysb = p.box("<b>WMS / fulfilment service</b><br>stock, allocation, rate shopping,<br>labels, tracking, returns", 330, 280, 300, 100, OURS)
ext = [("Shopify", "orders/create webhooks,<br>fulfilments (GraphQL)", 90), ("EasyPost + Shippo", "rates, labels,<br>tracking webhooks", 200),
       ("ShipStation (3PL)", "orders, SHIP_NOTIFY", 310), ("Odoo 20 (ERP)", "stock quants (JSON-2 API)", 420), ("Email (SMTP)", "shipping, tracking, returns", 530)]
boxes = [p.box(f"<b>{a}</b><br>{b}", 780, y, 300, 70, EXT) for a, b, y in ext]
p.arrow(cust, boxes[0], "buys", dashed=True, points=[(75, 125)])
p.arrow(cust, sysb, "returns portal")
p.arrow(ops, sysb, "receive returns")
for b in boxes:
    p.arrow(sysb, b, "")
p.legend(1160, 430)
pages.append(p)

# ---------- 2. Containers ----------
p = Page("cnt", "2 Containers", 1600, 820)
p.title("Containers (C4 level 2)")
app_ = p.box("<b>app</b> (Fastify, Node 24)<br>webhooks: Shopify, EasyPost, ShipStation<br>returns API + portal (Tabler)", 380, 120, 420, 90, OURS)
wk = p.box("<b>worker</b> x2<br>outbox: ship, email, Shopify fulfil,<br>ShipStation order, Odoo stock", 380, 330, 420, 90, OURS)
pg = p.db("Postgres 17<br>stock_levels (CHECK reserved <= on_hand),<br>orders, shipments, tracking, returns,<br>inbox, outbox, stock_moves", 380, 520, 420, 160)
sim = p.box("<b>provider simulator</b> (CI/local)<br>or live EasyPost, Shippo, ShipStation, Shopify", 940, 120, 420, 70, EXT)
odoo = p.box("<b>Odoo 20</b> Inventory<br>JSON-2 API, API key", 940, 330, 420, 70, EXT)
mail = p.box("SMTP (Mailpit locally)", 940, 450, 420, 50, INFRA)
shop = p.box("Shopify store", 60, 120, 240, 60, EXT)
p.arrow(shop, app_, "signed webhooks")
p.arrow(app_, pg, "reserve (one tx)", points=[(340, 165), (340, 600)])
p.arrow(wk, pg, "SKIP LOCKED")
p.arrow(wk, sim, "rates, labels, orders", points=[(860, 375), (860, 155)])
p.arrow(sim, app_, "tracking, SHIP_NOTIFY", dashed=True)
p.arrow(wk, odoo, "stock")
p.arrow(wk, mail, "", points=[(900, 400), (900, 475)])
p.legend(60, 600)
pages.append(p)

# ---------- 3. Deployment ----------
p = Page("dep", "3 Deployment", 1500, 700)
p.title("Deployment: containers on any host; CI runs the whole stack with real Odoo")
p.group("Host / container platform", 40, 90, 860, 560, INFRA)
for i, (t, c) in enumerate([("app (stateless, scale out behind a load balancer)", OURS), ("worker x N (outbox, SKIP LOCKED)", OURS),
                             ("postgres 17 (managed in production)", DATA), ("odoo 20 (or the client's existing Odoo)", EXT), ("smtp relay", INFRA)]):
    p.box(t, 70, 130 + i * 95, 800, 70, c)
p.group("GitHub Actions", 960, 90, 500, 560, INFRA)
for i, t in enumerate(["check: typecheck + 9 unit tests", "end-to-end: compose up, 11 flow tests", "Odoo 20: init Inventory, bootstrap, full push",
                       "parity: Odoo on-hand = WMS for every row"]):
    p.box(t, 980, 130 + i * 120, 460, 80, INFRA)
pages.append(p)

# ---------- 4. Data flow ----------
p = Page("df", "4 Data flow", 1650, 620)
p.title("Data flow: order to doorstep to return")
a = p.box("orders/create<br>(HMAC, inbox dedupe)", 40, 150, 180, 70, EXT)
b = p.box("plan: one parcel if possible,<br>else nearest-first split", 260, 150, 220, 70, OURS)
c = p.db("stock_levels<br>reserved += q (guarded)", 520, 140, 200, 90)
d = p.box("rate shop EasyPost + Shippo<br>cheapest within promise", 760, 150, 230, 70, OURS)
e = p.box("buy label (idempotency key)<br>on_hand -= q, reserved -= q", 1030, 150, 240, 70, OURS)
f = p.box("Shopify fulfil, email,<br>Odoo quant", 1310, 150, 200, 70, OURS)
g = p.box("3PL: ShipStation order<br>-> SHIP_NOTIFY -> stock out", 760, 290, 230, 70, OURS)
h = p.box("tracking webhooks<br>one email per status", 1030, 290, 240, 70, OURS)
i = p.box("return: RMA + label<br>receive -> on_hand += q -> Odoo", 1030, 430, 240, 70, OURS)
x = p.box("shortage -> backorder email", 260, 300, 220, 50, RED)
for s, t in [(a, b), (b, c), (c, d), (d, e), (e, f), (e, h), (h, i)]:
    p.arrow(s, t, "")
p.arrow(c, g, "3PL location", points=[(620, 325)])
p.arrow(b, x, "", color=RED)
p.legend(60, 430)
pages.append(p)

# ---------- 5. Sequence ----------
p = Page("seq", "5 Sequence", 1700, 960)
p.title("Sequence: order, label, tracking", "Normal path in black, failure paths in red")
xs = lifelines(p, [("Shopify", EXT), ("app", OURS), ("Postgres", DATA), ("worker", OURS), ("EasyPost / Shippo", EXT), ("Customer", EXT)], height=800)
msg(p, xs, 0, 1, "orders/create + X-Shopify-Hmac-Sha256", 160)
msg(p, xs, 1, 2, "inbox insert; plan; reserve (guarded UPDATE); outbox ship", 200)
msg(p, xs, 1, 0, "200 (fast; shipping is async)", 240)
msg(p, xs, 3, 2, "claim outbox row (SKIP LOCKED)", 285)
msg(p, xs, 3, 4, "quotes from both (parallel, 4 s timeout)", 325)
msg(p, xs, 3, 4, "buy cheapest within promise (idempotency key)", 365)
msg(p, xs, 3, 2, "labelled; stock out; outbox fulfil + email + odoo", 405)
msg(p, xs, 3, 0, "fulfillmentCreate (tracking)", 445)
msg(p, xs, 4, 1, "tracker.updated (HMAC)", 490)
msg(p, xs, 1, 5, "email: in transit / out for delivery / delivered", 530)
p.add(f"rounded=1;arcSize=4;html=1;whiteSpace=wrap;fillColor=none;strokeColor={RED};strokeWidth=1.5;fontSize=12;align=left;verticalAlign=top;spacingLeft=12;spacingTop=6;",
      "<b>alt: failure paths</b>", 40, 570, 1640, 370)
msg(p, xs, 0, 1, "same webhook / same order again -> duplicate, nothing new", 620, RED)
msg(p, xs, 2, 1, "stock gone for some lines -> partially allocated, backorder email", 665, RED)
msg(p, xs, 4, 3, "EasyPost 503 -> skipped, recorded; Shippo label", 710, RED)
msg(p, xs, 3, 2, "handler error -> retry 2^n s, dead after 8", 755, RED)
msg(p, xs, 4, 1, "same status twice / late 'in_transit' after delivered -> ignored", 800, RED)
msg(p, xs, 1, 0, "bad HMAC -> 401", 845, RED)
pages.append(p)

# ---------- 6. Use cases ----------
p = Page("uc", "6 Use cases", 1400, 700)
p.title("Use cases")
cu = p.person("Customer", 80, 220)
wh = p.person("Warehouse team", 1250, 200)
fin = p.person("Finance / ops", 1250, 460)
p.group("Fulfilment service", 260, 90, 900, 570, OURS)
items = [("Get shipping and tracking emails", 290, 140), ("Return items in the portal", 290, 240), ("Get a return label", 290, 340),
         ("Receive returned parcels", 740, 140), ("Ship 3PL orders automatically", 740, 240), ("See stock per location", 740, 340),
         ("Audit every rate quote", 740, 440), ("Stock in Odoo matches", 740, 540)]
els = [p.add(f"ellipse;html=1;whiteSpace=wrap;fillColor={FILL[OURS]};strokeColor={OURS};fontSize=11;", t, x, y, 380, 56) for t, x, y in items]
for k in range(3):
    p.line(cu, els[k])
for k in (3, 4, 5):
    p.line(wh, els[k])
for k in (6, 7):
    p.line(fin, els[k])
pages.append(p)

# ---------- 7. Modules ----------
p = Page("mod", "7 Modules", 1500, 720)
p.title("Modules")
for k, (t, f) in enumerate([("src/domain/allocate.ts", ["plan(): single location first, nearest splits"]), ("src/domain/rates.ts", ["choose(): promise days, no express downgrade"]),
                            ("src/domain/orders.ts", ["ingest: zod, lock rows, reserve, shipments"]), ("src/domain/shipping.ts", ["rate shop, buy, stock out / 3PL"]),
                            ("src/domain/tracking.ts + returns.ts", ["events, emails, RMA, restock"])]):
    p.table(t, f, 60, 110 + k * 110, OURS, 380)
for k, (t, f) in enumerate([("src/adapters/carriers.ts", ["EasyPost, Shippo -> Quote"]), ("src/adapters/partners.ts", ["Shopify GraphQL, ShipStation, Odoo JSON-2"]),
                            ("src/jobs/outbox.ts", ["SKIP LOCKED, backoff, dead letters"]), ("src/server.ts", ["webhooks, returns API, portal"]), ("sim/server.ts", ["provider simulator"])]):
    p.table(t, f, 510, 110 + k * 110, OURS if k < 4 else EXT, 380)
p.table("tests", ["unit: 9 (allocation, rates, HMAC)", "e2e: 11 flows + Odoo parity", "oversell: 60 concurrent orders"], 960, 110, INFRA, 360)
pages.append(p)

# ---------- 8. ERD ----------
p = Page("erd", "8 ERD", 1650, 800)
p.title("Database")
loc = p.table("locations", ["<b>id</b>", "kind (own|3pl), lat, lon", "odoo_location_id"], 60, 110, DATA, 260)
sku = p.table("skus", ["<b>sku</b>", "title, weight_g, odoo_product_id"], 60, 280, DATA, 260)
sl = p.table("stock_levels", ["<b>location_id, sku</b>", "on_hand >= 0, reserved >= 0", "CHECK reserved <= on_hand"], 380, 110, OURS, 280)
o = p.table("orders", ["<b>id</b>", "shopify_order_id (unique)", "email, ship address + coords", "service_level, status"], 720, 110, OURS, 280)
ol = p.table("order_lines", ["<b>order_id, line_no</b>", "sku, qty, unit_price"], 720, 330, OURS, 280)
al = p.table("allocations", ["<b>id</b>", "order, location, sku, qty", "shipment_id"], 380, 330, OURS, 280)
sh = p.table("shipments", ["<b>id</b>", "order, location (unique pair)", "carrier, service, rate, est_days", "provider, label_url, tracking_code", "rates jsonb (all quotes)"], 1060, 110, OURS, 300)
te = p.table("tracking_events", ["<b>id</b>", "shipment_id, status (unique pair)", "notified"], 1060, 380, OURS, 300)
rt = p.table("returns + return_lines", ["<b>rma</b>", "order, status, label, location", "sku, qty"], 720, 520, OURS, 280)
ib = p.table("inbox / outbox / stock_moves", ["inbox (source, event_id) unique", "outbox dedupe_key unique, status, attempts", "stock_moves: every delta + reason"], 1060, 560, INFRA, 300)
rel = f"edgeStyle=entityRelationEdgeStyle;html=1;endArrow=ERmandOne;startArrow=ERzeroToMany;strokeColor={GREY};"
for a, b in [(sl, loc), (sl, sku), (ol, o), (al, o), (al, loc), (sh, o), (te, sh), (rt, o)]:
    p.add(rel, edge=True, src=a, tgt=b)
pages.append(p)

# ---------- 9. States ----------
p = Page("st", "9 State machine", 1600, 640)
p.title("State machines: shipment and return")
d1 = p.dot(40, 135)
s = [p.state(t, 100 + i * 210, 120, c, 180) for i, (t, c) in enumerate([("pending", EXT), ("rated", INFRA), ("labelled", OURS), ("in_transit", OURS), ("out_for_delivery", OURS), ("delivered", DATA)])]
p.arrow(d1, s[0], "")
for a, b in zip(s, s[1:], strict=False):
    p.arrow(a, b, "")
p3 = p.state("sent_to_3pl", 310, 260, OURS, 180)
p.arrow(s[0], p3, "3PL location", points=[(190, 285)])
p.arrow(p3, s[2], "SHIP_NOTIFY", points=[(610, 285)])
ex = p.state("exception (email)", 730, 260, RED, 180)
p.arrow(s[3], ex, "failure", color=RED)
d2 = p.dot(40, 465)
r = [p.state(t, 100 + i * 250, 450, c, 200) for i, (t, c) in enumerate([("requested", EXT), ("label_sent", OURS), ("received (restock, Odoo)", DATA), ("refunded", DATA)])]
p.arrow(d2, r[0], "")
for a, b in zip(r, r[1:], strict=False):
    p.arrow(a, b, "")
p.legend(1350, 420)
pages.append(p)

OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text('<mxfile host="generate_diagrams.py">' + "".join(pg.xml() for pg in pages) + "</mxfile>\n", encoding="utf-8")
print(f"wrote {OUT} ({len(pages)} pages)")
