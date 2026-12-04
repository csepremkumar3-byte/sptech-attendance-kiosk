import dotenv from 'dotenv';
dotenv.config({ path: new URL('../.env', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1') });
import sequelize from '../src/config/database.js';

async function migrate() {
  try {
    await sequelize.authenticate();
    console.log('✓ Connected to database');
    await sequelize.query('ALTER TABLE attendances ADD COLUMN IF NOT EXISTS punch_logs TEXT;');
    await sequelize.query('ALTER TABLE attendances ADD COLUMN IF NOT EXISTS permission_hours DOUBLE PRECISION NOT NULL DEFAULT 0;');
    await sequelize.query('ALTER TABLE attendances ADD COLUMN IF NOT EXISTS office_slip_hours DOUBLE PRECISION NOT NULL DEFAULT 0;');
    await sequelize.query('ALTER TABLE attendances ADD COLUMN IF NOT EXISTS office_slip_no VARCHAR(255);');
    await sequelize.query('ALTER TABLE attendances ADD COLUMN IF NOT EXISTS outside_hours DOUBLE PRECISION NOT NULL DEFAULT 0;');
    await sequelize.query('ALTER TABLE attendances ADD COLUMN IF NOT EXISTS shortfall_hours DOUBLE PRECISION NOT NULL DEFAULT 0;');
    console.log('✓ All attendance tally, permission, and office slip columns ensured on attendances table');
    process.exit(0);
  } catch (err) {
    console.error('Migration error:', err.message);
    process.exit(1);
  }
}

migrate();
