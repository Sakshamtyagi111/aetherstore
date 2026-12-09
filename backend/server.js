const express = require('express');
const { Pool } = require('pg');
const os = require('os');

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 5000;
const POD_NAME = process.env.POD_NAME || os.hostname();
const NODE_NAME = process.env.NODE_NAME || 'unknown-node';

const pool = new Pool({
  host: process.env.DB_HOST || 'postgres-service',
  port: parseInt(process.env.DB_PORT || '5432', 10),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
});

async function initDB() {
  let retries = 10;
  while (retries > 0) {
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS products (
          id SERIAL PRIMARY KEY,
          name VARCHAR(120) NOT NULL,
          category VARCHAR(60) NOT NULL,
          price NUMERIC(10, 2) NOT NULL,
          badge VARCHAR(40),
          image TEXT NOT NULL,
          description TEXT NOT NULL
        );
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS orders (
          id SERIAL PRIMARY KEY,
          customer_name VARCHAR(120) NOT NULL,
          customer_email VARCHAR(120) NOT NULL,
          items JSONB NOT NULL,
          total NUMERIC(10, 2) NOT NULL,
          served_by_pod VARCHAR(120),
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
      `);

      const { rows } = await pool.query('SELECT COUNT(*) FROM products');
      if (parseInt(rows[0].count, 10) === 0) {
        await pool.query(`
          INSERT INTO products (name, category, price, badge, image, description) VALUES
          ('Keychron Q1 Pro Mechanical Keyboard', 'Peripherals', 199.00, 'Best Seller', 'https://images.unsplash.com/photo-1595225476474-87563907a212?auto=format&fit=crop&w=800&q=80', 'Custom QMK/VIA wireless aluminum mechanical keyboard with tactile switches.'),
          ('Sony WH-1000XM5 ANC Headphones', 'Audio', 349.99, 'Top Rated', 'https://images.unsplash.com/photo-1618366712010-f4ae9c647dcb?auto=format&fit=crop&w=800&q=80', 'Industry-leading noise cancellation with 30-hour battery life and spatial audio.'),
          ('Dell UltraSharp 27" 4K USB-C Hub', 'Monitors', 579.00, 'Pro Choice', 'https://images.unsplash.com/photo-1527443224154-c4a3942d3acf?auto=format&fit=crop&w=800&q=80', 'IPS Black panel technology with 90W power delivery and factory color calibration.'),
          ('CalDigit TS4 Thunderbolt 4 Dock', 'Accessories', 399.95, 'New', 'https://images.unsplash.com/photo-1625842268584-8f3296236761?auto=format&fit=crop&w=800&q=80', '18 ports of connectivity with 98W charging and 2.5GbE Ethernet.'),
          ('Herman Miller Aeron Ergonomic Chair', 'Workspace', 1295.00, 'Featured', 'https://images.unsplash.com/photo-1505843490538-5133c6c7d0e1?auto=format&fit=crop&w=800&q=80', 'Pellicle suspension seating with PostureFit SL spinal support.'),
          ('BenQ ScreenBar Halo LED Light', 'Workspace', 179.00, 'Popular', 'https://images.unsplash.com/photo-1513506003901-1e6a229e2d15?auto=format&fit=crop&w=800&q=80', 'Asymmetric optical desk lamp with wireless controller and backlight.')
        `);
      }
      console.log('Database initialized successfully');
      return;
    } catch (err) {
      retries -= 1;
      console.log(`Waiting for DB... retries left: ${retries}`);
      await new Promise((res) => setTimeout(res, 3000));
    }
  }
}

// Health Probes
app.get('/healthz', (req, res) => {
  res.status(200).json({ status: 'alive', pod: POD_NAME });
});

app.get('/readyz', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.status(200).json({ status: 'ready', db: 'connected', pod: POD_NAME });
  } catch (err) {
    res.status(503).json({ status: 'not-ready', error: err.message });
  }
});

// Products Endpoint
app.get('/api/products', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM products ORDER BY id ASC');
    res.json({
      clusterMeta: { pod: POD_NAME, node: NODE_NAME, storeName: process.env.STORE_NAME || 'AetherStore' },
      products: rows,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Orders Endpoints (Tests PV/PVC Persistence)
app.get('/api/orders', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM orders ORDER BY created_at DESC LIMIT 20');
    res.json({ pod: POD_NAME, orders: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/orders', async (req, res) => {
  const { customerName, customerEmail, items, total } = req.body;
  if (!customerName || !customerEmail || !items || !items.length) {
    return res.status(400).json({ error: 'Invalid order payload' });
  }
  try {
    const { rows } = await pool.query(
      'INSERT INTO orders (customer_name, customer_email, items, total, served_by_pod) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [customerName, customerEmail, JSON.stringify(items), total, POD_NAME]
    );
    res.status(201).json({ message: 'Order confirmed', order: rows[0], servedBy: POD_NAME });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// CPU Stress Endpoint to trigger HPA Autoscaling
app.get('/api/stress', (req, res) => {
  const end = Date.now() + 4000;
  while (Date.now() < end) {
    Math.sqrt(Math.random() * 999999);
  }
  res.json({ message: 'CPU load burst completed', pod: POD_NAME });
});

initDB().then(() => {
  app.listen(PORT, () => console.log(`Backend running on port ${PORT} (${POD_NAME})`));
});
