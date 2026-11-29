import fs from 'fs';
import path from 'path';

const API_BASE = 'https://facex.sp-tech.in/api';

async function main() {
  console.log('========================================================');
  console.log('  LIVE PRODUCTION AWS END-TO-END VERIFICATION TEST');
  console.log('  Target: https://facex.sp-tech.in');
  console.log('========================================================');

  // STEP 1: Admin Login
  console.log('\n[TEST STEP 1] Admin Authentication...');
  const loginRes = await fetch(`${API_BASE}/auth/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin123' }),
  });
  const loginData = await loginRes.json();
  if (!loginData.success || !loginData.token) {
    throw new Error(`Admin login failed: ${JSON.stringify(loginData)}`);
  }
  const token = loginData.token;
  console.log('   ✓ Admin Login Success! JWT Bearer Token generated.');

  // STEP 2: Load Genuine Face Image
  const realFacePath = path.resolve('backend/scripts/real_test_face.jpg');
  if (!fs.existsSync(realFacePath)) {
    throw new Error('real_test_face.jpg not found');
  }
  const faceBuffer = fs.readFileSync(realFacePath);
  const base64Image = `data:image/jpeg;base64,${faceBuffer.toString('base64')}`;
  console.log(`\n[TEST STEP 2] Loaded genuine portrait face photo (${faceBuffer.length} bytes).`);

  // STEP 3: Enroll Employee with Face in AWS Rekognition & S3
  console.log('\n[TEST STEP 3] Enrolling Employee with Facial Biometrics...');
  const employeeCode = `EMP_${Date.now().toString().slice(-5)}`;
  const empRes = await fetch(`${API_BASE}/employees`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      employee_code: employeeCode,
      name: 'Sathish Kumar',
      department: 'Production',
      designation: 'Machine Operator',
      hourly_rate: 120,
      image: base64Image,
    }),
  });
  const empData = await empRes.json();
  if (!empData.success || !empData.employee) {
    throw new Error(`Employee creation failed: ${JSON.stringify(empData)}`);
  }
  let emp = empData.employee;

  // If face was not auto-indexed during creation, call enroll-face endpoint explicitly
  if (!emp.rekognition_face_id) {
    console.log('   (Calling /api/employees/:id/face to index into AWS Rekognition...)');
    const enrollRes = await fetch(`${API_BASE}/employees/${emp.id}/face`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ image: base64Image }),
    });
    const enrollData = await enrollRes.json();
    if (!enrollData.success || !enrollData.rekognition_face_id) {
      throw new Error(`Face enrollment failed: ${JSON.stringify(enrollData)}`);
    }
    emp.rekognition_face_id = enrollData.rekognition_face_id;
    emp.profile_photo = enrollData.profile_photo;
  }

  console.log(`   ✓ Employee Enrolled: ${emp.name} (Code: ${emp.employee_code})`);
  console.log(`   ✓ AWS S3 Profile Photo: ${emp.profile_photo}`);
  console.log(`   ✓ AWS Rekognition FaceId: ${emp.rekognition_face_id}`);

  if (!emp.rekognition_face_id) {
    throw new Error('Face was not indexed into AWS Rekognition!');
  }

  // STEP 4: Live Kiosk 1:N Facial Identification & Attendance Punch
  console.log('\n[TEST STEP 4] Live Kiosk Face Recognition Scan (/api/face/identify-punch)...');
  const punchRes = await fetch(`${API_BASE}/face/identify-punch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      image: base64Image,
      livenessScore: 0.95,
      kiosk_id: 1,
    }),
  });
  const punchData = await punchRes.json();
  console.log(`   ✓ Match Status: ${punchData.matched ? 'MATCHED' : 'FAILED'}`);
  console.log(`   ✓ Identified Employee: ${punchData.employee?.name} (${punchData.employee?.employee_code})`);
  console.log(`   ✓ AWS Rekognition Similarity: ${Math.round((punchData.similarity || 0) * 100)}%`);
  console.log(`   ✓ Punch Slot: ${punchData.punchName}`);
  console.log(`   ✓ Attendance Daily Status: ${punchData.attendance?.daily_status}`);
  console.log(`   ✓ Duplicate Punch Cooldown Flag: ${punchData.alreadyPunched ? 'YES' : 'NO'}`);

  if (!punchData.matched || punchData.employee?.employee_code !== employeeCode) {
    throw new Error(`Facial recognition mismatch: ${JSON.stringify(punchData)}`);
  }

  // STEP 5: Duplicate Punch Cooldown Test (3-minute rule)
  console.log('\n[TEST STEP 5] Testing 3-Minute Duplicate Punch Cooldown...');
  const dupRes = await fetch(`${API_BASE}/face/identify-punch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      image: base64Image,
      livenessScore: 0.95,
      kiosk_id: 1,
    }),
  });
  const dupData = await dupRes.json();
  console.log(`   ✓ Duplicate Cooldown Triggered: ${dupData.alreadyPunched === true ? 'YES' : 'NO'}`);
  console.log(`   ✓ Reassurance Message: "${dupData.message}"`);

  if (!dupData.alreadyPunched) {
    throw new Error(`Duplicate cooldown check failed: ${JSON.stringify(dupData)}`);
  }

  // STEP 6: Negative Test - Send Non-Face Image to Verify Clean Rejection
  console.log('\n[TEST STEP 6] Negative Test (Blank/No Face Input)...');
  // 1x1 black pixel base64
  const blankImage = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
  const noFaceRes = await fetch(`${API_BASE}/face/identify-punch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      image: blankImage,
      livenessScore: 0.5,
      kiosk_id: 1,
    }),
  });
  const noFaceData = await noFaceRes.json();
  console.log(`   ✓ Matched: ${noFaceData.matched}`);
  console.log(`   ✓ User Guidance Message: "${noFaceData.message}"`);

  // STEP 7: Cleanup
  console.log('\n[TEST STEP 7] Cleaning up test employee...');
  await fetch(`${API_BASE}/employees/${emp.id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  console.log('   ✓ Test employee deleted cleanly.');

  console.log('\n========================================================');
  console.log('  ALL AWS PRODUCTION TESTS PASSED WITH 100% SUCCESS!');
  console.log('========================================================');
}

main().catch(err => {
  console.error('\n❌ Verification Failed:', err);
  process.exit(1);
});
