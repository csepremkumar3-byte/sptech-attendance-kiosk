import dotenv from 'dotenv';
dotenv.config({ path: new URL('../.env', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1') });
import { ListFacesCommand, DeleteFacesCommand } from '@aws-sdk/client-rekognition';
import { S3Client, ListObjectsV2Command, DeleteObjectsCommand } from '@aws-sdk/client-s3';
import sequelize from '../src/config/database.js';
import {
  Shift,
  LeaveType,
  Kiosk,
  SystemSetting,
} from '../src/models/index.js';
import { getRekognitionClient, ensureCollectionExists } from '../src/services/awsRekognitionService.js';

const COLLECTION_ID = process.env.AWS_REKOGNITION_COLLECTION_ID || 'sptech_employee_faces';
const S3_BUCKET = process.env.AWS_S3_BUCKET;
const REGION = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || 'ap-south-1';

const GENERAL_SHIFTS = [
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

const GENERAL_LEAVE_TYPES = [
  { name: 'Casual Leave', annual_limit: 12 },
  { name: 'Sick Leave', annual_limit: 12 },
  { name: 'Earned Leave', annual_limit: 15 },
];

async function wipeRekognitionCollection() {
  try {
    const rek = getRekognitionClient();
    await ensureCollectionExists();
    let nextToken = undefined;
    let totalDeleted = 0;
    do {
      const listed = await rek.send(
        new ListFacesCommand({ CollectionId: COLLECTION_ID, MaxResults: 100, NextToken: nextToken })
      );
      const faceIds = (listed.Faces || []).map((f) => f.FaceId).filter(Boolean);
      if (faceIds.length > 0) {
        await rek.send(new DeleteFacesCommand({ CollectionId: COLLECTION_ID, FaceIds: faceIds }));
        totalDeleted += faceIds.length;
      }
      nextToken = listed.NextToken;
    } while (nextToken);
    console.log(`✓ AWS Rekognition collection "${COLLECTION_ID}" cleared (${totalDeleted} faces removed)`);
  } catch (err) {
    console.warn('Rekognition clear warning:', err.message);
  }
}

async function wipeS3Photos() {
  if (!S3_BUCKET) return;
  try {
    const config = { region: REGION };
    if (process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY) {
      config.credentials = {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
      };
    }
    const s3 = new S3Client(config);
    let continuationToken = undefined;
    let totalDeleted = 0;
    do {
      const listed = await s3.send(
        new ListObjectsV2Command({
          Bucket: S3_BUCKET,
          Prefix: 'profile-photos/',
          ContinuationToken: continuationToken,
        })
      );
      const objects = (listed.Contents || []).map((o) => ({ Key: o.Key })).filter((o) => o.Key);
      if (objects.length > 0) {
        await s3.send(
          new DeleteObjectsCommand({
            Bucket: S3_BUCKET,
            Delete: { Objects: objects },
          })
        );
        totalDeleted += objects.length;
      }
      continuationToken = listed.NextContinuationToken;
    } while (continuationToken);
    console.log(`✓ S3 bucket "${S3_BUCKET}" profile-photos/ cleared (${totalDeleted} objects removed)`);
  } catch (err) {
    console.warn('S3 clear warning:', err.message);
  }
}

async function resetProduction() {
  try {
    await sequelize.authenticate();
    console.log('✓ Connected to PostgreSQL database');

    // 1. Wipe all operational & employee data (preserving admins, kiosks, general leave types, general shifts)
    const tablesToTruncate = [
      'face_verification_logs',
      'attendances',
      'leave_requests',
      'leave_balances',
      'advances',
      'payrolls',
      'salary_histories',
      'audit_logs',
      'employees',
    ];

    for (const tbl of tablesToTruncate) {
      await sequelize.query(`TRUNCATE TABLE "${tbl}" RESTART IDENTITY CASCADE;`);
    }
    console.log('✓ Cleared all employee, attendance, leave request, advance, payroll, salary history, face log, and audit tables');

    // 2. Keep ONLY the 3 General Shifts (all strictly 1.0x OT)
    await sequelize.query('TRUNCATE TABLE "shifts" RESTART IDENTITY CASCADE;');
    for (const s of GENERAL_SHIFTS) {
      await Shift.create(s);
    }
    console.log('✓ Reset Shifts to the 3 General Shifts (all OT = 1.0x)');

    // 3. Preserve existing General Leave Types (or seed defaults if empty)
    const existingLeaveTypes = await LeaveType.findAll({ order: [['id', 'ASC']] });
    if (existingLeaveTypes.length === 0) {
      for (const lt of GENERAL_LEAVE_TYPES) {
        await LeaveType.create(lt);
      }
      console.log('✓ Seeded default General Leave Types');
    } else {
      console.log(`✓ Kept ${existingLeaveTypes.length} General Leave Types:`, existingLeaveTypes.map((l) => l.name).join(', '));
    }

    // 4. Ensure at least one active Kiosk exists
    const kioskCount = await Kiosk.count();
    if (kioskCount === 0) {
      await Kiosk.create({
        device_name: 'KIOSK-001 (Main Entrance)',
        location: 'Main Gate',
        is_active: true,
      });
      console.log('✓ Created default active Kiosk');
    }

    // 5. Ensure attendance_start_date is set to Today IST (live)
    const todayIst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const [setting, created] = await SystemSetting.findOrCreate({
      where: { key: 'attendance_start_date' },
      defaults: { value: todayIst, updated_by: null },
    });
    if (!created) {
      setting.value = todayIst;
      await setting.save();
    }
    console.log(`✓ Attendance start date set to live (${todayIst})`);

    // 6. Clear AWS Rekognition faces & S3 profile photos
    await wipeRekognitionCollection();
    await wipeS3Photos();

    console.log('✓ PRODUCTION CLEAN RESET COMPLETE');
    process.exit(0);
  } catch (err) {
    console.error('Reset failed:', err);
    process.exit(1);
  }
}

resetProduction();
