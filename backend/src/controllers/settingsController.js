import { SystemSetting } from '../models/index.js';
import { logAudit } from '../services/auditService.js';

function getTodayIst() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

export async function getAttendanceStartDate(req, res) {
  try {
    const todayIst = getTodayIst();
    const setting = await SystemSetting.findOne({ where: { key: 'attendance_start_date' } });
    const startDate = setting?.value || todayIst;
    const isLive = todayIst >= startDate;

    return res.json({
      success: true,
      attendance_start_date: startDate,
      today_ist: todayIst,
      is_live: isLive,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function setAttendanceStartDate(req, res) {
  try {
    const { attendance_start_date } = req.body;
    if (!attendance_start_date || !/^\d{4}-\d{2}-\d{2}$/.test(String(attendance_start_date).trim())) {
      return res.status(400).json({ success: false, message: 'Valid date (YYYY-MM-DD) is required.' });
    }

    const cleanDate = String(attendance_start_date).trim();
    const [setting, created] = await SystemSetting.findOrCreate({
      where: { key: 'attendance_start_date' },
      defaults: { value: cleanDate, updated_by: req.user?.id || null },
    });

    const oldVal = created ? null : setting.value;
    if (!created) {
      setting.value = cleanDate;
      setting.updated_by = req.user?.id || null;
      await setting.save();
    }

    await logAudit({
      admin_id: req.user?.id,
      action: 'SET_ATTENDANCE_START_DATE',
      module: 'SYSTEM',
      record_id: setting.id,
      old_value: { attendance_start_date: oldVal },
      new_value: { attendance_start_date: cleanDate, setByRole: req.user?.role },
      req,
    });

    const todayIst = getTodayIst();
    return res.json({
      success: true,
      message: todayIst >= cleanDate
        ? `Live attendance enabled (starts ${cleanDate}).`
        : `Real attendance scheduled to start on ${cleanDate}.`,
      attendance_start_date: cleanDate,
      today_ist: todayIst,
      is_live: todayIst >= cleanDate,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}
