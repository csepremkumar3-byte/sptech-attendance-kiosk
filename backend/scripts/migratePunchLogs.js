import dotenv from 'dotenv';
dotenv.config({ path: new URL('../.env', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1') });
import sequelize from '../src/config/database.js';

async function migrate() {
  try {
    await sequelize.authenticate();
    console.log('✓ Connected to database');
    await sequelize.query('ALTER TABLE attendances ADD COLUMN IF NOT EXISTS punch_logs TEXT;');
    console.log('✓ Column punch_logs ensured on attendances table');
    process.exit(0);
  } catch (err) {
    console.error('Migration error:', err.message);
    process.exit(1);
  }
}

migrate();
