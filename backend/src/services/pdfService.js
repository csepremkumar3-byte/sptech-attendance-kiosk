import PDFDocument from 'pdfkit';
import { Payroll, Employee, Shift, Attendance, SalarySlip } from '../models/index.js';
import { Op } from 'sequelize';
import { getTodayIst } from '../controllers/settingsController.js';

// Helper to convert numbers to words (Indian financial format)
function numberToWords(num) {
  const a = [
    '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
    'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen',
  ];
  const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  const n = Math.floor(Math.max(0, Number(num) || 0));
  if (n === 0) return 'Zero Rupees Only';

  function convertGroup(val) {
    let str = '';
    if (val >= 100) {
      str += a[Math.floor(val / 100)] + ' Hundred ';
      val %= 100;
    }
    if (val >= 20) {
      str += b[Math.floor(val / 10)] + ' ' + a[val % 10];
    } else if (val > 0) {
      str += a[val];
    }
    return str.trim();
  }

  let words = '';
  const crore = Math.floor(n / 10000000);
  const lakh = Math.floor((n % 10000000) / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const remainder = n % 1000;

  if (crore > 0) words += convertGroup(crore) + ' Crore ';
  if (lakh > 0) words += convertGroup(lakh) + ' Lakh ';
  if (thousand > 0) words += convertGroup(thousand) + ' Thousand ';
  if (remainder > 0) words += convertGroup(remainder);

  return (words.trim() + ' Rupees Only').replace(/\s+/g, ' ');
}

function fmtRs(val) {
  return `Rs. ${Number(val || 0).toFixed(2)}`;
}

/**
 * Generates an employee Salary Slip PDF directly in memory (Buffer) — 100% Lambda safe.
 * Also upserts the SalarySlip record in the database.
 */
export async function generateSalarySlipBuffer(payrollId) {
  const payroll = await Payroll.findByPk(payrollId, {
    include: [
      {
        model: Employee,
        as: 'employee',
        include: [{ model: Shift, as: 'shift' }],
      },
    ],
  });

  if (!payroll) {
    throw new Error('Payroll record not found');
  }

  const employee = payroll.employee;
  const isPartTime = String(employee?.employment_type || 'FULL_TIME').toUpperCase() === 'PART_TIME';
  const pfEnabled = !isPartTime && Boolean(employee?.pf_enabled);
  const monthStr = payroll.month;

  // For the active current month, keep the stored payroll row synced with latest employee rate & PF setting
  if (monthStr === getTodayIst().slice(0, 7)) {
    try {
      const { calculateEmployeeMonthlyPayroll } = await import('./payrollService.js');
      const liveCalc = await calculateEmployeeMonthlyPayroll(employee.id, monthStr);
      const inc = Number(payroll.incentive) || 0;
      const ben = Number(payroll.benefits) || 0;
      const ded = Number(payroll.deductions) || 0;
      const adv = Number(payroll.advance_settled) || 0;
      const liveTotal = Math.max(
        0,
        Math.round((liveCalc.basePay + liveCalc.otPay + inc + ben - ded - liveCalc.epfDeduction - adv) * 100) / 100
      );
      if (
        Math.abs(Number(payroll.base_pay || 0) - liveCalc.basePay) > 0.005 ||
        Math.abs(Number(payroll.ot_pay || 0) - liveCalc.otPay) > 0.005 ||
        Math.abs(Number(payroll.epf_deduction || 0) - liveCalc.epfDeduction) > 0.005 ||
        Math.abs(Number(payroll.total_salary || 0) - liveTotal) > 0.005
      ) {
        payroll.base_pay = liveCalc.basePay;
        payroll.ot_pay = liveCalc.otPay;
        payroll.epf_deduction = liveCalc.epfDeduction;
        payroll.total_salary = liveTotal;
        await payroll.save();
      }
    } catch (syncErr) {
      console.warn('Salary slip live-sync notice:', syncErr.message);
    }
  }

  const [year, month] = monthStr.split('-').map(Number);
  const startDate = `${monthStr}-01`;
  const lastDay = new Date(year, month, 0).getDate();
  const endDate = `${monthStr}-${String(lastDay).padStart(2, '0')}`;

  const attendances = await Attendance.findAll({
    where: {
      employee_id: employee.id,
      date: { [Op.between]: [startDate, endDate] },
    },
  });

  let workingDays = 0;
  let sundayCompDays = 0;
  let hoursWorked = 0;
  let otHours = 0;
  for (const a of attendances) {
    const worked = Number(a.hours_worked || 0);
    if (a.daily_status === 'PRESENT' || a.daily_status === 'LATE') workingDays += 1;
    else if (a.daily_status === 'HALF_DAY' || a.daily_status === 'HALF_DAY_LEAVE') workingDays += 0.5;
    if (!isPartTime && a.is_sunday_comp) sundayCompDays += 1;
    hoursWorked += worked;
    otHours += isPartTime ? 0 : Number(a.ot_hours || 0);
  }

  const fileName = `salary_slip_${employee.employee_code}_${monthStr}.pdf`;
  const relativeUrl = `/api/salary-slips/${payroll.id}/download`;

  const buffer = await new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Company Header
    doc.fillColor('#0f4c81').font('Helvetica-Bold').fontSize(19).text('SPTech Enterprises Pvt Ltd', { align: 'center' });
    doc.fillColor('#475569').font('Helvetica').fontSize(9.5).text('Attendance & Payroll Management System', { align: 'center' });
    doc.text('Tech Park Avenue, Guindy, Chennai - 600032, Tamil Nadu, India', { align: 'center' });
    doc.moveDown(0.8);

    // Title Banner
    const titleBoxY = doc.y;
    doc.rect(40, titleBoxY, 515, 26).fill('#1a73c7');
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(11.5).text(
      `SALARY SLIP FOR THE MONTH OF ${monthStr}`,
      40,
      titleBoxY + 7,
      { width: 515, align: 'center' }
    );

    // Employee & Attendance Info Grid
    const startY = titleBoxY + 38;
    const gridHeight = 118;

    doc.rect(40, startY - 4, 515, gridHeight).fillAndStroke('#f8fafc', '#e2e8f0');
    doc.fillColor('#0f172a').fontSize(9);

    const col1X = 50;
    const col1ValX = 145;
    const col1Width = 145;

    doc.font('Helvetica-Bold').text('Employee Name:', col1X, startY);
    doc.font('Helvetica').text(
      `${employee.name || ''}${employee.surname ? ` ${employee.surname}` : ''}`.trim(),
      col1ValX,
      startY,
      { width: col1Width }
    );

    doc.font('Helvetica-Bold').text('Employee ID:', col1X, startY + 18);
    doc.font('Helvetica').text(employee.employee_code || '-', col1ValX, startY + 18, { width: col1Width });

    doc.font('Helvetica-Bold').text('Employment Type:', col1X, startY + 36);
    doc.font('Helvetica').text(isPartTime ? 'Part-Time (Hourly)' : 'Full-Time', col1ValX, startY + 36, { width: col1Width });

    doc.font('Helvetica-Bold').text('Department:', col1X, startY + 54);
    doc.font('Helvetica').text(employee.department || '-', col1ValX, startY + 54, { width: col1Width });

    doc.font('Helvetica-Bold').text('Joining Date:', col1X, startY + 72);
    doc.font('Helvetica').text(employee.date_of_joining || '-', col1ValX, startY + 72, { width: col1Width });

    doc.font('Helvetica-Bold').text('EPF / UAN No:', col1X, startY + 90);
    doc.font('Helvetica-Bold').fillColor(pfEnabled ? '#0f4c81' : '#64748b').text(
      pfEnabled ? (employee.epf_number || `TN/MAS/0048123/${employee.employee_code}`) : 'Not Applicable',
      col1ValX,
      startY + 90,
      { width: col1Width + 10 }
    );
    doc.fillColor('#0f172a');

    // Right Column
    const col2X = 310;
    const col2ValX = 425;
    const col2Width = 120;

    doc.font('Helvetica-Bold').text('Working Days:', col2X, startY);
    doc.font('Helvetica').text(
      `${workingDays} Days${sundayCompDays > 0 ? ` (${sundayCompDays} Sun Comp)` : ''}`,
      col2ValX,
      startY,
      { width: col2Width, align: 'right' }
    );

    doc.font('Helvetica-Bold').text('Hours Worked:', col2X, startY + 18);
    doc.font('Helvetica').text(`${hoursWorked.toFixed(2)} Hrs`, col2ValX, startY + 18, { width: col2Width, align: 'right' });

    doc.font('Helvetica-Bold').text('Overtime Hours:', col2X, startY + 36);
    doc.font('Helvetica').text(`${otHours.toFixed(2)} Hrs`, col2ValX, startY + 36, { width: col2Width, align: 'right' });

    doc.font('Helvetica-Bold').text('Assigned Shift:', col2X, startY + 54);
    doc.font('Helvetica').text(
      isPartTime ? 'Hourly (Part-Time)' : (employee.shift ? employee.shift.shift_name : 'General Shift'),
      col2ValX - 20,
      startY + 54,
      { width: col2Width + 20, align: 'right' }
    );

    doc.font('Helvetica-Bold').text('Hourly Rate:', col2X, startY + 72);
    doc.font('Helvetica').text(`${fmtRs(employee.salary_per_hour ?? 0)} / hr`, col2ValX, startY + 72, { width: col2Width, align: 'right' });

    doc.font('Helvetica-Bold').text('PF Scheme:', col2X, startY + 90);
    doc.font('Helvetica-Bold').fillColor(pfEnabled ? '#16a34a' : '#64748b').text(
      isPartTime ? 'Exempt (Part-Time)' : (pfEnabled ? 'PF Active (12%)' : 'Not Applicable (No PF)'),
      col2ValX,
      startY + 90,
      { width: col2Width, align: 'right' }
    );
    doc.fillColor('#0f172a');

    // Earnings and Deductions Table
    const tableTop = startY + gridHeight + 14;

    doc.rect(40, tableTop, 255, 22).fillAndStroke('#e2e8f0', '#cbd5e1');
    doc.rect(295, tableTop, 260, 22).fillAndStroke('#e2e8f0', '#cbd5e1');

    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(9.5);
    doc.text('EARNINGS', 48, tableTop + 6, { width: 140 });
    doc.text('AMOUNT', 195, tableTop + 6, { width: 90, align: 'right' });
    doc.text('DEDUCTIONS', 305, tableTop + 6, { width: 150 });
    doc.text('AMOUNT', 455, tableTop + 6, { width: 90, align: 'right' });

    let rowY = tableTop + 28;
    doc.font('Helvetica').fontSize(9).fillColor('#334155');

    const basePay = Number(payroll.base_pay || 0);
    const otPay = isPartTime ? 0 : Number(payroll.ot_pay || 0);
    const incentive = Number(payroll.incentive || 0);
    const benefits = Number(payroll.benefits || 0);
    const epfAmt = pfEnabled ? Number(payroll.epf_deduction ?? 0) : 0;
    const advAmt = Number(payroll.advance_settled || 0);
    const otherDed = Number(payroll.deductions || 0);

    const grossEarnings = basePay + otPay + incentive + benefits;
    const totalDeductions = epfAmt + advAmt + otherDed;
    const netSalary = Number(payroll.total_salary || 0);

    // Row 1
    doc.text('Base Pay (Working Hours)', 48, rowY, { width: 145 });
    doc.text(fmtRs(basePay), 195, rowY, { width: 90, align: 'right' });
    doc.font('Helvetica-Bold').text(pfEnabled ? 'PF (Employee 12%)' : 'PF (Not Applicable)', 305, rowY, { width: 150 });
    doc.font('Helvetica-Bold').text(fmtRs(epfAmt), 455, rowY, { width: 90, align: 'right' });
    doc.font('Helvetica');

    // Row 2
    rowY += 19;
    doc.text('Overtime (OT) Pay', 48, rowY, { width: 145 });
    doc.text(fmtRs(otPay), 195, rowY, { width: 90, align: 'right' });
    doc.text('Advance Settled', 305, rowY, { width: 150 });
    doc.text(fmtRs(advAmt), 455, rowY, { width: 90, align: 'right' });

    // Row 3
    rowY += 19;
    doc.text('Performance Incentive', 48, rowY, { width: 145 });
    doc.text(fmtRs(incentive), 195, rowY, { width: 90, align: 'right' });
    doc.text('Other Deductions / LOP', 305, rowY, { width: 150 });
    doc.text(fmtRs(otherDed), 455, rowY, { width: 90, align: 'right' });

    // Row 4
    rowY += 19;
    doc.text('Special Allowances', 48, rowY, { width: 145 });
    doc.text(fmtRs(benefits), 195, rowY, { width: 90, align: 'right' });
    doc.font('Helvetica-Oblique').text(pfEnabled ? 'Employer PF Info (12%)' : 'Employer PF Info (N/A)', 305, rowY, { width: 150 });
    doc.font('Helvetica-Oblique').text(fmtRs(epfAmt), 455, rowY, { width: 90, align: 'right' });
    doc.font('Helvetica');

    // Row 5: Subtotals
    rowY += 22;
    doc.rect(40, rowY, 255, 20).fillAndStroke('#f1f5f9', '#cbd5e1');
    doc.rect(295, rowY, 260, 20).fillAndStroke('#f1f5f9', '#cbd5e1');

    doc.font('Helvetica-Bold').fontSize(9).fillColor('#0f172a');
    doc.text('Total Gross Earnings:', 48, rowY + 5, { width: 145 });
    doc.text(fmtRs(grossEarnings), 195, rowY + 5, { width: 90, align: 'right' });
    doc.text('Total Deductions:', 305, rowY + 5, { width: 150 });
    doc.text(fmtRs(totalDeductions), 455, rowY + 5, { width: 90, align: 'right' });

    // Net Salary Payable Box
    rowY += 30;
    doc.rect(40, rowY, 515, 30).fillAndStroke('#0f4c81', '#0f4c81');
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(11);
    doc.text('NET SALARY PAYABLE:', 50, rowY + 9);
    doc.fontSize(12.5).text(fmtRs(netSalary), 340, rowY + 8, { width: 205, align: 'right' });

    // Amount in Words
    rowY += 38;
    doc.fontSize(9.5).font('Helvetica-Bold').fillColor('#334155');
    doc.text('Amount in words: ', 45, rowY, { continued: true });
    doc.font('Helvetica').text(numberToWords(netSalary));

    rowY += 18;
    doc.fontSize(8).font('Helvetica-Oblique').fillColor('#64748b');
    doc.text(
      isPartTime
        ? '* Part-Time employee compensation is calculated strictly on hourly basis (no OT, PF, or bonus).'
        : pfEnabled
          ? '* PF Note: Employee Provident Fund (PF) is enabled and calculated at 12% on regular base pay.'
          : '* PF Note: Provident Fund (PF) deduction is optional and not enabled for this employee.',
      45,
      rowY,
      { width: 510 }
    );

    // Signatures footer
    const signY = 715;
    doc.moveTo(60, signY).lineTo(200, signY).strokeColor('#94a3b8').stroke();
    doc.moveTo(355, signY).lineTo(495, signY).strokeColor('#94a3b8').stroke();

    doc.font('Helvetica').fontSize(9).fillColor('#475569');
    doc.text('Employee Signature', 60, signY + 6, { width: 140, align: 'center' });
    doc.text('Authorized Signatory', 355, signY + 6, { width: 140, align: 'center' });

    doc.fontSize(7.5).fillColor('#94a3b8').text(
      'This is a system-generated electronic salary slip from SPTech Attendance & Payroll System.',
      40,
      760,
      { width: 515, align: 'center' }
    );

    doc.end();
  });

  // Upsert SalarySlip DB record
  let slip = await SalarySlip.findOne({ where: { payroll_id: payroll.id } });
  if (!slip) {
    slip = await SalarySlip.create({
      payroll_id: payroll.id,
      pdf_url: relativeUrl,
      generated_on: new Date(),
    });
  } else {
    slip.pdf_url = relativeUrl;
    slip.generated_on = new Date();
    await slip.save();
  }

  return { buffer, fileName, slip };
}

// Backwards-compatible wrapper used by payrollService.js
export async function generateSalarySlipPdf(payrollId) {
  const { slip } = await generateSalarySlipBuffer(payrollId);
  return slip;
}
