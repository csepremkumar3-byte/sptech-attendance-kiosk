import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { calculateRangeBonus } from '../services/bonusService.js';
import { logAudit } from '../services/auditService.js';

export async function calculateBonus(req, res) {
  try {
    let {
      startMonth = '2025-11',
      endMonth = '2026-10',
      percentage = 8.33,
      incentive = 0,
      employeeId,
    } = req.query;

    if (!startMonth) startMonth = '2025-11';
    if (!endMonth) endMonth = '2026-10';

    if (!/^\d{4}-\d{2}$/.test(startMonth) || !/^\d{4}-\d{2}$/.test(endMonth)) {
      startMonth = '2025-11';
      endMonth = '2026-10';
    }

    const report = await calculateRangeBonus({
      startMonth,
      endMonth,
      bonusPercentage: parseFloat(percentage) || 8.33,
      bonusIncentive: parseFloat(incentive) || 0,
      employeeId: employeeId ? parseInt(employeeId) : null,
    });

    if (req.user) {
      await logAudit({
        admin_id: req.user.id,
        action: 'CALCULATE_BONUS',
        module: 'PAYROLL',
        new_value: {
          startMonth,
          endMonth,
          percentage: report.config.bonusPercentage,
          incentive: report.config.bonusIncentive,
          totalBonusPayable: report.companyTotals.totalBonusPayable,
        },
        req,
      });
    }

    return res.json({
      success: true,
      data: report,
      ...report,
    });
  } catch (err) {
    console.error('Bonus calculation error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function exportBonusCsv(req, res) {
  try {
    let {
      startMonth = '2025-11',
      endMonth = '2026-10',
      percentage = 8.33,
      incentive = 0,
      employeeId,
    } = req.query;

    if (!startMonth) startMonth = '2025-11';
    if (!endMonth) endMonth = '2026-10';

    const report = await calculateRangeBonus({
      startMonth,
      endMonth,
      bonusPercentage: parseFloat(percentage) || 8.33,
      bonusIncentive: parseFloat(incentive) || 0,
      employeeId: employeeId ? parseInt(employeeId, 10) : null,
    });

    // Generate clean CSV
    const rows = [];
    rows.push(['SPTech Enterprises Pvt Ltd - Bonus Statement']);
    rows.push([`Period: ${report.period.startLabel} to ${report.period.endLabel} (${report.period.totalMonths} Months)`]);
    rows.push([`Bonus Rate: ${report.config.bonusPercentage}% | Additional Incentive: ₹${report.config.bonusIncentive} | Rule: OT Excluded`]);
    rows.push([]);

    // Headers
    rows.push([
      'Employee Code',
      'Employee Name',
      'Department',
      'Days Worked',
      'Total Base Salary (₹) [Eligible]',
      'OT Salary (₹) [Excluded]',
      'Gross Total (₹)',
      'Bonus %',
      'Calculated Bonus (₹)',
      'Bonus Incentive (₹)',
      'Net Bonus Payable (₹)'
    ]);

    for (const r of report.employees) {
      rows.push([
        r.employee.employee_code,
        `"${r.employee.name}"`,
        r.employee.department,
        r.summary.totalDaysWorked,
        r.summary.totalEligibleSalary.toFixed(2),
        r.summary.totalOtSalary.toFixed(2),
        r.summary.totalGrossEarnings.toFixed(2),
        `${r.summary.bonusPercentage}%`,
        r.summary.bonusFromBase.toFixed(2),
        r.summary.bonusIncentive.toFixed(2),
        r.summary.netBonusPayable.toFixed(2),
      ]);
    }

    rows.push([]);
    rows.push([
      'TOTAL',
      '',
      '',
      '',
      (report.companyTotals.totalEligibleSalary || 0).toFixed(2),
      (report.companyTotals.totalOtSalaryExcluded || 0).toFixed(2),
      '',
      '',
      '',
      '',
      (report.companyTotals.totalBonusPayable || 0).toFixed(2)
    ]);

    const csvContent = rows.map(r => r.join(',')).join('\n');
    const fileName = `SPTech_Bonus_${startMonth}_to_${endMonth}.csv`;

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    return res.send(csvContent);
  } catch (err) {
    console.error('Export bonus error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function exportBonusExcel(req, res) {
  try {
    const {
      startMonth = '2025-11',
      endMonth = '2026-10',
      percentage = 8.33,
      incentive = 0,
      employeeId,
    } = req.query;

    const report = await calculateRangeBonus({
      startMonth: startMonth || '2025-11',
      endMonth: endMonth || '2026-10',
      bonusPercentage: parseFloat(percentage) || 8.33,
      bonusIncentive: parseFloat(incentive) || 0,
      employeeId: employeeId ? parseInt(employeeId, 10) : null,
    });

    const wb = new ExcelJS.Workbook();
    wb.creator = 'SPTech Bonus Working';
    wb.created = new Date();

    const sheet = wb.addWorksheet('Bonus Statement');
    sheet.columns = [
      { header: 'Employee Code', key: 'code', width: 15 },
      { header: 'Employee Name', key: 'name', width: 24 },
      { header: 'Department', key: 'department', width: 18 },
      { header: 'Days Worked', key: 'days', width: 13 },
      { header: 'Eligible Base Salary (Rs)', key: 'eligible', width: 22 },
      { header: 'OT Salary Excluded (Rs)', key: 'otExcl', width: 21 },
      { header: 'Gross Total (Rs)', key: 'gross', width: 16 },
      { header: 'Bonus %', key: 'pct', width: 11 },
      { header: 'Base Bonus (Rs)', key: 'baseBonus', width: 16 },
      { header: 'Incentive (Rs)', key: 'incentive', width: 14 },
      { header: 'Net Bonus Payable (Rs)', key: 'netBonus', width: 20 },
    ];
    sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F4C81' } };

    for (const r of report.employees) {
      sheet.addRow({
        code: r.employee_code,
        name: r.name,
        department: r.department,
        days: r.totalDaysWorked,
        eligible: r.totalEligibleSalary,
        otExcl: r.totalOtSalary,
        gross: r.totalGrossEarnings,
        pct: `${r.bonusPercentage}%`,
        baseBonus: r.bonusFromBase,
        incentive: r.bonusIncentive,
        netBonus: r.netBonusPayable,
      });
    }

    const totalRow = sheet.addRow({
      code: 'TOTAL',
      name: '',
      eligible: report.companyTotals.totalEligibleSalary || 0,
      otExcl: report.companyTotals.totalOtSalaryExcluded || 0,
      netBonus: report.companyTotals.totalBonusPayable || 0,
    });
    totalRow.font = { bold: true };
    totalRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };

    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    const fileName = `SPTech_Bonus_${startMonth}_to_${endMonth}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(buffer);
  } catch (err) {
    console.error('Export bonus Excel error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function exportBonusPdf(req, res) {
  try {
    const {
      startMonth = '2025-11',
      endMonth = '2026-10',
      percentage = 8.33,
      incentive = 0,
      employeeId,
    } = req.query;

    const report = await calculateRangeBonus({
      startMonth: startMonth || '2025-11',
      endMonth: endMonth || '2026-10',
      bonusPercentage: parseFloat(percentage) || 8.33,
      bonusIncentive: parseFloat(incentive) || 0,
      employeeId: employeeId ? parseInt(employeeId, 10) : null,
    });

    const buffer = await new Promise((resolve, reject) => {
      const doc = new PDFDocument({ margin: 32, size: 'A4', layout: 'landscape' });
      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      doc.fillColor('#0f4c81').font('Helvetica-Bold').fontSize(15).text('SPTech Enterprises Pvt Ltd — Bonus Working Statement', 32, 26);
      doc.fillColor('#475569').font('Helvetica').fontSize(8.5).text(
        `Period: ${report.period.startLabel} to ${report.period.endLabel}  |  Rate: ${report.config.bonusPercentage}%  |  Rule: OT Excluded & Full-Time Staff Only`,
        32,
        46
      );

      const startX = 32;
      const colWidths = [56, 130, 80, 48, 86, 80, 52, 76, 72, 92];
      const headers = ['Code', 'Employee Name', 'Department', 'Days', 'Base Eligible', 'OT Excluded', 'Rate', 'Base Bonus', 'Incentive', 'Net Bonus (Rs)'];
      const totalWidth = colWidths.reduce((a, b) => a + b, 0);

      let y = 70;
      const drawHeader = (topY) => {
        doc.rect(startX, topY, totalWidth, 20).fill('#0f4c81');
        doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(7.5);
        let cx = startX;
        headers.forEach((h, i) => {
          doc.text(h, cx + 3, topY + 6, { width: colWidths[i] - 6, align: i >= 3 ? 'right' : 'left', lineBreak: false });
          cx += colWidths[i];
        });
        return topY + 20;
      };

      y = drawHeader(y);
      const rows = report.employees.map((r) => ({
        cells: [
          r.employee_code,
          r.name,
          r.department,
          r.totalDaysWorked,
          r.totalEligibleSalary.toFixed(2),
          r.totalOtSalary.toFixed(2),
          `${r.bonusPercentage}%`,
          r.bonusFromBase.toFixed(2),
          r.bonusIncentive.toFixed(2),
          r.netBonusPayable.toFixed(2),
        ],
      }));

      if (rows.length > 0) {
        rows.push({
          __isTotal: true,
          cells: [
            'TOTAL',
            `${rows.length} Staff`,
            '',
            '',
            (report.companyTotals.totalEligibleSalary || 0).toFixed(2),
            (report.companyTotals.totalOtSalaryExcluded || 0).toFixed(2),
            '',
            '',
            '',
            (report.companyTotals.totalBonusPayable || 0).toFixed(2),
          ],
        });
      }

      if (rows.length === 0) {
        doc.rect(startX, y, totalWidth, 20).fillAndStroke('#f8fafc', '#e2e8f0');
        doc.fillColor('#64748b').font('Helvetica').fontSize(8).text('No eligible bonus records found for this period.', startX + 8, y + 6);
      } else {
        rows.forEach((row, idx) => {
          if (y > doc.page.height - 56) {
            doc.addPage();
            y = drawHeader(36);
          }
          const bg = row.__isTotal ? '#e2e8f0' : idx % 2 === 0 ? '#ffffff' : '#f8fafc';
          doc.rect(startX, y, totalWidth, 18).fillAndStroke(bg, '#e2e8f0');
          doc.fillColor('#0f172a').font(row.__isTotal ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.5);
          let cx = startX;
          row.cells.forEach((val, i) => {
            doc.text(String(val ?? ''), cx + 3, y + 5, { width: colWidths[i] - 6, align: i >= 3 ? 'right' : 'left', ellipsis: true, lineBreak: false });
            cx += colWidths[i];
          });
          y += 18;
        });
      }

      doc.end();
    });

    const fileName = `SPTech_Bonus_${startMonth}_to_${endMonth}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(buffer);
  } catch (err) {
    console.error('Export bonus PDF error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
}
