import dotenv from 'dotenv';
dotenv.config({ path: new URL('../.env', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1') });
import bcrypt from 'bcryptjs';
import sequelize from '../src/config/database.js';
import { Admin, Shift } from '../src/models/index.js';

const STANDARD_GENERAL_SHIFTS = [
  {
    shift_name: '1st Shift (7:00 AM - 3:30 PM)',
    morning_in: '07:00:00',
    lunch_out: '11:30:00',
    lunch_in: '12:00:00',
    evening_out: '15:30:00',
    ot_rate_multiplier: 1.0,
  },
  {
    shift_name: '2nd Shift (8:30 AM - 5:00 PM)',
    morning_in: '08:30:00',
    lunch_out: '12:30:00',
    lunch_in: '13:00:00',
    evening_out: '17:00:00',
    ot_rate_multiplier: 1.0,
  },
  {
    shift_name: '3rd Shift (9:00 AM - 5:30 PM)',
    morning_in: '09:00:00',
    lunch_out: '13:00:00',
    lunch_in: '13:30:00',
    evening_out: '17:30:00',
    ot_rate_multiplier: 1.0,
  },
];

async function migrate() {
  try {
    await sequelize.authenticate();
    console.log('✓ Connected to database');

    // Attendance tally, permission, office slip, and Sunday compensatory columns
    await sequelize.query('ALTER TABLE attendances ADD COLUMN IF NOT EXISTS punch_logs TEXT;');
    await sequelize.query('ALTER TABLE attendances ADD COLUMN IF NOT EXISTS permission_hours DOUBLE PRECISION NOT NULL DEFAULT 0;');
    await sequelize.query('ALTER TABLE attendances ADD COLUMN IF NOT EXISTS office_slip_hours DOUBLE PRECISION NOT NULL DEFAULT 0;');
    await sequelize.query('ALTER TABLE attendances ADD COLUMN IF NOT EXISTS office_slip_no VARCHAR(255);');
    await sequelize.query('ALTER TABLE attendances ADD COLUMN IF NOT EXISTS outside_hours DOUBLE PRECISION NOT NULL DEFAULT 0;');
    await sequelize.query('ALTER TABLE attendances ADD COLUMN IF NOT EXISTS shortfall_hours DOUBLE PRECISION NOT NULL DEFAULT 0;');
    await sequelize.query('ALTER TABLE attendances ADD COLUMN IF NOT EXISTS is_sunday_comp BOOLEAN NOT NULL DEFAULT FALSE;');

    // Employee employment_type (FULL_TIME / PART_TIME) & Admin-only no_lunch_punch exception
    await sequelize.query("ALTER TABLE employees ADD COLUMN IF NOT EXISTS employment_type VARCHAR(32) NOT NULL DEFAULT 'FULL_TIME';");
    await sequelize.query('ALTER TABLE employees ADD COLUMN IF NOT EXISTS no_lunch_punch BOOLEAN NOT NULL DEFAULT FALSE;');

    // System Settings table (e.g. attendance_start_date)
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS system_settings (
        id SERIAL PRIMARY KEY,
        key VARCHAR(255) NOT NULL UNIQUE,
        value TEXT,
        updated_by INTEGER,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    // Ensure leave day & balance columns support 0.5 (half-day) floats in PostgreSQL
    await sequelize.query('ALTER TABLE leave_requests ALTER COLUMN number_of_days TYPE DOUBLE PRECISION USING number_of_days::double precision;');
    await sequelize.query('ALTER TABLE leave_balances ALTER COLUMN allocated TYPE DOUBLE PRECISION USING allocated::double precision;');
    await sequelize.query('ALTER TABLE leave_balances ALTER COLUMN used TYPE DOUBLE PRECISION USING used::double precision;');
    await sequelize.query('ALTER TABLE leave_balances ALTER COLUMN remaining TYPE DOUBLE PRECISION USING remaining::double precision;');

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

    // Seed the 3 standard General Shifts ONLY if not already present (never alters existing shifts/employees)
    for (const def of STANDARD_GENERAL_SHIFTS) {
      const existing = await Shift.findOne({ where: { shift_name: def.shift_name } });
      if (!existing) {
        await Shift.create(def);
        console.log('✓ Created standard shift:', def.shift_name);
      } else {
        console.log('✓ Standard shift already exists:', def.shift_name);
      }
    }

    console.log('✓ Safe additive database migration & general shifts complete');
    process.exit(0);
  } catch (err) {
    console.error('Migration error:', err.message);
    process.exit(1);
  }
}

migrate();
