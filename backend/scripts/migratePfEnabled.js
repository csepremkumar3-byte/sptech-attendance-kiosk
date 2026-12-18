import 'dotenv/config';
import sequelize from '../src/config/database.js';
import { Employee, Payroll } from '../src/models/index.js';
import { resyncEmployeePayrolls } from '../src/services/payrollService.js';
import { getTodayIst } from '../src/controllers/settingsController.js';

async function run() {
  try {
    await sequelize.authenticate();
    const dialect = sequelize.getDialect();
    console.log(`Connected to database (${dialect}).`);

    if (dialect === 'postgres') {
      await sequelize.query(`
        ALTER TABLE employees
        ADD COLUMN IF NOT EXISTS pf_enabled BOOLEAN NOT NULL DEFAULT FALSE;
      `);
      console.log('✓ Verified/added employees.pf_enabled column (PostgreSQL, default FALSE).');
    } else {
      const [cols] = await sequelize.query(`PRAGMA table_info(employees);`);
      const hasCol = Array.isArray(cols) && cols.some((c) => c.name === 'pf_enabled');
      if (!hasCol) {
        await sequelize.query(`
          ALTER TABLE employees
          ADD COLUMN pf_enabled BOOLEAN NOT NULL DEFAULT 0;
        `);
        console.log('✓ Added employees.pf_enabled column (SQLite, default FALSE).');
      } else {
        console.log('✓ employees.pf_enabled column already exists.');
      }
    }

    const activeCount = await Employee.count({ where: { status: 'ACTIVE' } });
    const totalCount = await Employee.count();
    console.log(`✓ Live employees intact: ${activeCount} ACTIVE / ${totalCount} TOTAL.`);

    // Re-sync any existing payroll rows for the current IST month so rates & optional PF take effect immediately
    const currentMonth = getTodayIst().slice(0, 7);
    const currentPayrolls = await Payroll.findAll({ where: { month: currentMonth } });
    console.log(`Found ${currentPayrolls.length} saved payroll record(s) for ${currentMonth}. Re-syncing...`);
    for (const p of currentPayrolls) {
      const updated = await resyncEmployeePayrolls(p.employee_id, [currentMonth]);
      for (const u of updated) {
        console.log(
          `  ✓ Re-synced Payroll #${u.id} (emp ${u.employee_id}, ${u.month}): base=${u.base_pay}, ot=${u.ot_pay}, pf=${u.epf_deduction}, net=${u.total_salary}`
        );
      }
    }

    console.log('Migration complete!');
    process.exit(0);
  } catch (err) {
    console.error('Migration failed:', err);
    process.exit(1);
  }
}

run();
