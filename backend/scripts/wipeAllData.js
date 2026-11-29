import dotenv from 'dotenv';
dotenv.config();

import sequelize from '../src/config/database.js';
import {
  Admin,
  Employee,
  Attendance,
  FaceVerificationLog,
  Payroll,
  SalarySlip,
  Advance,
  LeaveRequest,
  LeaveBalance,
  Kiosk,
  Shift,
} from '../src/models/index.js';

import {
  RekognitionClient,
  DeleteCollectionCommand,
  CreateCollectionCommand,
  DescribeCollectionCommand,
} from '@aws-sdk/client-rekognition';

import {
  S3Client,
  ListObjectsV2Command,
  DeleteObjectsCommand,
} from '@aws-sdk/client-s3';

const REGION = process.env.AWS_REGION || 'ap-south-1';
const COLLECTION_ID = process.env.AWS_REKOGNITION_COLLECTION_ID || 'sptech_employee_faces';
const S3_BUCKET = process.env.AWS_S3_BUCKET || 'sptech-attendance-photos-0416';

async function wipeAll() {
  console.log('========================================================');
  console.log('  STARTING COMPLETE DATA WIPE & FACTORY RESET');
  console.log('========================================================');

  // 1. Connect to Database
  await sequelize.authenticate();
  console.log('✓ Connected to database');

  // 2. Wipe Database Tables in FK Order
  console.log('--> Wiping database tables...');
  
  const faceLogsDeleted = await FaceVerificationLog.destroy({ where: {}, truncate: false });
  console.log(`✓ Face Verification Logs deleted: ${faceLogsDeleted}`);

  const attendancesDeleted = await Attendance.destroy({ where: {}, truncate: false });
  console.log(`✓ Attendances deleted: ${attendancesDeleted}`);

  const slipsDeleted = await SalarySlip.destroy({ where: {}, truncate: false });
  console.log(`✓ Salary Slips deleted: ${slipsDeleted}`);

  const payrollsDeleted = await Payroll.destroy({ where: {}, truncate: false });
  console.log(`✓ Payroll Records deleted: ${payrollsDeleted}`);

  const advancesDeleted = await Advance.destroy({ where: {}, truncate: false });
  console.log(`✓ Advances deleted: ${advancesDeleted}`);

  const leaveRequestsDeleted = await LeaveRequest.destroy({ where: {}, truncate: false });
  console.log(`✓ Leave Requests deleted: ${leaveRequestsDeleted}`);

  const leaveBalancesDeleted = await LeaveBalance.destroy({ where: {}, truncate: false });
  console.log(`✓ Leave Balances deleted: ${leaveBalancesDeleted}`);

  const employeesDeleted = await Employee.destroy({ where: {}, truncate: false });
  console.log(`✓ Employees deleted: ${employeesDeleted}`);

  // 3. Wipe AWS Rekognition Face Collection
  console.log('--> Wiping AWS Rekognition Face Collection...');
  const rekognition = new RekognitionClient({
    region: REGION,
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID,
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    },
  });

  try {
    await rekognition.send(new DeleteCollectionCommand({ CollectionId: COLLECTION_ID }));
    console.log(`✓ Deleted old AWS Rekognition collection: ${COLLECTION_ID}`);
  } catch (err) {
    if (err.name === 'ResourceNotFoundException') {
      console.log(`Collection ${COLLECTION_ID} was already empty/not found.`);
    } else {
      console.warn('Rekognition delete warning:', err.message);
    }
  }

  // Re-create the collection fresh and empty
  try {
    const createRes = await rekognition.send(new CreateCollectionCommand({ CollectionId: COLLECTION_ID }));
    console.log(`✓ Re-created fresh, empty AWS Rekognition collection: ${COLLECTION_ID} (ARN: ${createRes.CollectionArn})`);
  } catch (err) {
    console.error('Error re-creating AWS collection:', err.message);
  }

  // 4. Wipe AWS S3 Photos Bucket
  console.log('--> Wiping AWS S3 Photos Bucket...');
  const s3 = new S3Client({
    region: REGION,
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID,
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    },
  });

  try {
    const listRes = await s3.send(new ListObjectsV2Command({ Bucket: S3_BUCKET }));
    if (listRes.Contents && listRes.Contents.length > 0) {
      const deleteParams = {
        Bucket: S3_BUCKET,
        Delete: {
          Objects: listRes.Contents.map((obj) => ({ Key: obj.Key })),
        },
      };
      await s3.send(new DeleteObjectsCommand(deleteParams));
      console.log(`✓ Deleted ${listRes.Contents.length} photo objects from S3 bucket ${S3_BUCKET}`);
    } else {
      console.log(`✓ S3 bucket ${S3_BUCKET} is already empty`);
    }
  } catch (s3Err) {
    console.warn('S3 wipe warning:', s3Err.message);
  }

  // 5. Ensure Default Admin exists
  const admin = await Admin.findOne();
  if (admin) {
    console.log(`✓ Admin preserved: "${admin.username}"`);
  } else {
    const bcrypt = (await import('bcryptjs')).default;
    const salt = await bcrypt.genSalt(10);
    const password_hash = await bcrypt.hash('admin123', salt);
    await Admin.create({ username: 'admin', password_hash, name: 'Chief Administrator' });
    console.log('✓ Re-seeded default Admin: admin / admin123');
  }

  console.log('========================================================');
  console.log('  DATA WIPE COMPLETE — SYSTEM IS CLEAN & FRESH');
  console.log('========================================================');
  process.exit(0);
}

wipeAll().catch((err) => {
  console.error('Fatal error during wipe:', err);
  process.exit(1);
});
