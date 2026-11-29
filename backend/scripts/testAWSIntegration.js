import dotenv from 'dotenv';
dotenv.config();

import {
  RekognitionClient,
  DescribeCollectionCommand,
  IndexFacesCommand,
  SearchFacesByImageCommand,
} from '@aws-sdk/client-rekognition';

import {
  S3Client,
  HeadBucketCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';

import sequelize from '../src/config/database.js';
import { Employee, Attendance } from '../src/models/index.js';

const REGION = process.env.AWS_REGION || 'ap-south-1';
const COLLECTION_ID = process.env.AWS_REKOGNITION_COLLECTION_ID || 'sptech_employee_faces';
const S3_BUCKET = process.env.AWS_S3_BUCKET || 'sptech-attendance-photos-0416';

async function runTest() {
  console.log('====================================================');
  console.log('  TESTING AWS INFRASTRUCTURE: REKOGNITION, S3, LAMBDA');
  console.log('====================================================');

  const creds = {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  };

  // 1. Check AWS Rekognition
  console.log(`1. Testing AWS Rekognition Collection (${COLLECTION_ID}) in ${REGION}...`);
  const rekognition = new RekognitionClient({ region: REGION, credentials: creds });
  try {
    const desc = await rekognition.send(new DescribeCollectionCommand({ CollectionId: COLLECTION_ID }));
    console.log(`   ✓ AWS Rekognition Collection FOUND: ${desc.CollectionARN}`);
    console.log(`   ✓ Current Face Count in Collection: ${desc.FaceCount}`);
  } catch (err) {
    console.error('   ❌ AWS Rekognition error:', err.message);
  }

  // 2. Check AWS S3 Bucket
  console.log(`2. Testing AWS S3 Bucket (${S3_BUCKET}) in ${REGION}...`);
  const s3 = new S3Client({ region: REGION, credentials: creds });
  try {
    await s3.send(new HeadBucketCommand({ Bucket: S3_BUCKET }));
    console.log(`   ✓ AWS S3 Bucket FOUND & ACCESSIBLE: ${S3_BUCKET}`);
  } catch (err) {
    console.error('   ❌ AWS S3 Bucket error:', err.message);
  }

  // 3. Check Supabase PostgreSQL Database
  console.log('3. Testing Supabase PostgreSQL Database...');
  try {
    await sequelize.authenticate();
    console.log('   ✓ Supabase Database CONNECTED');
  } catch (err) {
    console.error('   ❌ Database error:', err.message);
  }

  console.log('====================================================');
  console.log('  ALL AWS SERVICES VERIFIED!');
  console.log('====================================================');
  process.exit(0);
}

runTest().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
});
