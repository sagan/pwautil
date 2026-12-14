export const SAMPLE_DB_SQL = `
PRAGMA foreign_keys = ON;

CREATE TABLE categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  description TEXT
);

CREATE TABLE products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  unit_price REAL NOT NULL CHECK (unit_price >= 0),
  stock INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  country TEXT NOT NULL DEFAULT 'US',
  tier TEXT NOT NULL DEFAULT 'standard',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending',
  total_amount REAL NOT NULL DEFAULT 0,
  ordered_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price REAL NOT NULL
);

CREATE INDEX idx_products_category ON products(category_id);
CREATE INDEX idx_orders_customer ON orders(customer_id);
CREATE INDEX idx_orders_status ON orders(status);
CREATE INDEX idx_order_items_order ON order_items(order_id);

CREATE TRIGGER trg_order_items_after_insert
AFTER INSERT ON order_items
BEGIN
  UPDATE orders
  SET total_amount = (
    SELECT COALESCE(SUM(quantity * unit_price), 0)
    FROM order_items
    WHERE order_id = NEW.order_id
  )
  WHERE id = NEW.order_id;
END;

CREATE VIEW v_order_summary AS
SELECT
  o.id AS order_id,
  c.full_name AS customer_name,
  c.country,
  o.status,
  COUNT(oi.id) AS line_items,
  ROUND(o.total_amount, 2) AS total_amount,
  o.ordered_at
FROM orders o
JOIN customers c ON c.id = o.customer_id
LEFT JOIN order_items oi ON oi.order_id = o.id
GROUP BY o.id;

CREATE VIEW v_product_inventory AS
SELECT
  p.id,
  p.sku,
  p.name AS product_name,
  c.name AS category_name,
  p.unit_price,
  p.stock,
  ROUND(p.unit_price * p.stock, 2) AS inventory_value
FROM products p
JOIN categories c ON c.id = p.category_id;

INSERT INTO categories (name, description) VALUES
  ('Developer Tools', 'Compilers, editors, and local-first utilities'),
  ('Hardware', 'Keyboards, monitors, and USB-C accessories'),
  ('Books', 'Software engineering and database internals'),
  ('Audio', 'Studio headphones and USB microphones');

INSERT INTO products (sku, name, category_id, unit_price, stock, active, created_at) VALUES
  ('DEV-001', 'SQLite Internals Handbook', 3, 42.00, 38, 1, '2026-01-10 09:00:00'),
  ('DEV-002', 'Designing Data-Intensive Apps', 3, 54.50, 24, 1, '2026-01-12 11:30:00'),
  ('HW-101', 'Mechanical Keyboard 75%', 2, 149.00, 15, 1, '2026-02-01 14:20:00'),
  ('HW-102', '4K USB-C Display 27"', 2, 429.99, 7, 1, '2026-02-05 16:45:00'),
  ('HW-103', 'NVMe SSD Enclosure', 2, 34.99, 62, 1, '2026-02-18 08:15:00'),
  ('TOOL-201', 'Local SQL Studio Pro License', 1, 79.00, 999, 1, '2026-03-01 10:00:00'),
  ('AUD-301', 'Open-Back Studio Headphones', 4, 199.00, 12, 1, '2026-03-14 13:10:00'),
  ('AUD-302', 'Dynamic Cardioid USB Mic', 4, 129.50, 19, 1, '2026-03-20 17:05:00');

INSERT INTO customers (full_name, email, country, tier, created_at) VALUES
  ('Alice Chen', 'alice.chen@example.com', 'US', 'pro', '2026-01-05 08:12:00'),
  ('Kenji Sato', 'kenji.sato@example.jp', 'JP', 'enterprise', '2026-01-19 10:40:00'),
  ('Lukas Weber', 'lukas.weber@example.de', 'DE', 'standard', '2026-02-03 15:22:00'),
  ('Mei Lin', 'mei.lin@example.cn', 'CN', 'pro', '2026-02-14 12:00:00'),
  ('Sofia Rossi', 'sofia.rossi@example.it', 'IT', 'standard', '2026-03-02 19:30:00'),
  ('David Kim', 'david.kim@example.kr', 'KR', 'pro', '2026-03-11 07:45:00');

INSERT INTO orders (customer_id, status, ordered_at) VALUES
  (1, 'completed', '2026-03-15 10:20:00'),
  (2, 'completed', '2026-03-18 14:05:00'),
  (3, 'shipped', '2026-03-22 09:15:00'),
  (4, 'processing', '2026-03-25 16:40:00'),
  (5, 'pending', '2026-03-28 11:10:00'),
  (6, 'completed', '2026-03-29 18:55:00');

INSERT INTO order_items (order_id, product_id, quantity, unit_price) VALUES
  (1, 1, 1, 42.00),
  (1, 3, 1, 149.00),
  (2, 4, 2, 429.99),
  (2, 6, 3, 79.00),
  (3, 7, 1, 199.00),
  (3, 5, 2, 34.99),
  (4, 2, 1, 54.50),
  (4, 8, 1, 129.50),
  (5, 1, 2, 42.00),
  (6, 3, 1, 149.00),
  (6, 7, 1, 199.00);
`;

export interface SqlSnippet {
  id: string;
  labelKey: string;
  sql: string;
}

export const SQL_SNIPPETS: SqlSnippet[] = [
  {
    id: "list-objects",
    labelKey: "sqlite.snippet.listObjects",
    sql: "SELECT type, name, tbl_name, sql\nFROM sqlite_master\nWHERE name NOT LIKE 'sqlite_%'\nORDER BY type, name;",
  },
  {
    id: "create-table",
    labelKey: "sqlite.snippet.createTable",
    sql: "CREATE TABLE notes (\n  id INTEGER PRIMARY KEY AUTOINCREMENT,\n  title TEXT NOT NULL,\n  body TEXT,\n  created_at TEXT NOT NULL DEFAULT (datetime('now'))\n);\n\nINSERT INTO notes (title, body) VALUES ('Hello SQLite', 'Stored locally in OPFS!');\nSELECT * FROM notes;",
  },
  {
    id: "db-pragmas",
    labelKey: "sqlite.snippet.pragmas",
    sql: "PRAGMA database_list;\nPRAGMA page_size;\nPRAGMA page_count;\nPRAGMA journal_mode;\nPRAGMA foreign_keys;",
  },
  {
    id: "explain-plan",
    labelKey: "sqlite.snippet.explain",
    sql: "EXPLAIN QUERY PLAN\nSELECT * FROM sqlite_master WHERE type = 'table';",
  },
];
