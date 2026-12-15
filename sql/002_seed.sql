-- Two own warehouses (London, Manchester) and a Dutch 3PL; a small catalogue.
insert into locations (id, name, kind, country, lat, lon) values
  ('lon-wh', 'London warehouse', 'own', 'GB', 51.5072, -0.1276),
  ('man-wh', 'Manchester warehouse', 'own', 'GB', 53.4808, -2.2426),
  ('nl-3pl', 'Rotterdam 3PL', '3pl', 'NL', 51.9244, 4.4777);
insert into skus (sku, title, weight_g) values
  ('MUG-BLK', 'Stoneware mug, black', 450),
  ('MUG-WHT', 'Stoneware mug, white', 450),
  ('KETTLE-1', 'Gooseneck kettle', 1200),
  ('BEANS-1KG', 'Coffee beans 1 kg', 1050),
  ('GRINDER', 'Burr grinder', 2300);
insert into stock_levels (location_id, sku, on_hand) values
  ('lon-wh', 'MUG-BLK', 40), ('lon-wh', 'MUG-WHT', 25), ('lon-wh', 'KETTLE-1', 8), ('lon-wh', 'BEANS-1KG', 120),
  ('man-wh', 'MUG-BLK', 30), ('man-wh', 'KETTLE-1', 15), ('man-wh', 'GRINDER', 6), ('man-wh', 'BEANS-1KG', 60),
  ('nl-3pl', 'MUG-BLK', 50), ('nl-3pl', 'MUG-WHT', 50), ('nl-3pl', 'GRINDER', 20), ('nl-3pl', 'BEANS-1KG', 200);
