import dotenv from 'dotenv';
dotenv.config({ path: new URL('../.env', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1') });
import bcrypt from 'bcryptjs';
import sequelize from '../src/config/database.js';
import { Admin } from '../src/models/index.js';

async function migrate() {
  try {
    await sequelize.authenticate();
    console.log('✓ Connected to database');

    // Attendance tally, permission, and office slip columns
    await sequelize.query('ALTER TABLE attendances ADD COLUMN IF NOT EXISTS punch_logs TEXT;');
    await sequelize.query('ALTER TABLE attendances ADD COLUMN IF NOT EXISTS permission_hours DOUBLE PRECISION NOT NULL DEFAULT 0;');
    await sequelize.query('ALTER TABLE attendances ADD COLUMN IF NOT EXISTS office_slip_hours DOUBLE PRECISION NOT NULL DEFAULT 0;');
    await sequelize.query('ALTER TABLE attendances ADD COLUMN IF NOT EXISTS office_slip_no VARCHAR(255);');
    await sequelize.query('ALTER TABLE attendances ADD COLUMN IF NOT EXISTS outside_hours DOUBLE PRECISION NOT NULL DEFAULT 0;');
    await sequelize.query('ALTER TABLE attendances ADD COLUMN IF NOT EXISTS shortfall_hours DOUBLE PRECISION NOT NULL DEFAULT 0;');

    // Admin / HR role separation column
    await sequelize.query("ALTER TABLE admins ADD COLUMN IF NOT EXISTS role VARCHAR(32) NOT NULL DEFAULT 'ADMIN';");

    // Ensure default Admin has role ADMIN and single HR Officer account exists (hr / hr123)
    const adminUser = await Admin.findOne({ where: { username: 'admin' } });
    if (adminUser && adminUser.role !== 'ADMIN') {
      await adminUser.update({ role: 'ADMIN' });
    }

    const hrUser = await Admin.findOne({ where: { username: 'hr' } });
    if (!hrUser) {
      const salt = await bcrypt.genSalt(10);
      const password_hash = await bcrypt.hash('hr123', salt);
      await Admin.create({
        username: 'hr',
        password_hash,
        name: 'HR Officer',
        role: 'HR',
      });
      console.log('✓ Created single HR Officer account: hr / hr123');
    } else {
      console.log('✓ HR Officer account already exists:', hrUser.username, 'role:', hrUser.role);
    }

    console.log('✓ Database schema & HR role migration complete');
    process.exit(0);
  } catch (err) {
    console.error('Migration error:', err.message);
    process.exit(1);
  }
}

migrate();
