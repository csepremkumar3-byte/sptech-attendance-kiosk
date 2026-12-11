import dotenv from 'dotenv';
dotenv.config({ path: new URL('../.env', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1') });
import sequelize from '../src/config/database.js';

async function migrate() {
  try {
    await sequelize.authenticate();
    console.log('✓ Connected to database');
    await sequelize.query('ALTER TABLE employees ADD COLUMN IF NOT EXISTS attendance_start_date DATE;');
    console.log('✓ Additive column employees.attendance_start_date ensured (existing data 100% untouched)');
    process.exit(0);
  } catch (err) {
    console.error('Migration error:', err.message);
    process.exit(1);
  }
}

migrate();
