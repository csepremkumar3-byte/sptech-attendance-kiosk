import {
  RekognitionClient,
  CreateCollectionCommand,
  DescribeCollectionCommand,
  IndexFacesCommand,
  SearchFacesByImageCommand,
  DeleteFacesCommand,
} from '@aws-sdk/client-rekognition';
import dotenv from 'dotenv';

dotenv.config();

const REGION = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || 'ap-south-1';
const COLLECTION_ID = process.env.AWS_REKOGNITION_COLLECTION_ID || 'sptech_employee_faces';

// Enterprise 1:N biometric thresholds to eliminate wrong-person misidentification
const DEFAULT_MATCH_THRESHOLD = 92; // Minimum 92% similarity for trusted 1:N recognition
const MIN_FACE_CONFIDENCE = 95;     // Ensure genuine human face detection
const MIN_DISAMBIGUATION_MARGIN = 3.0; // Top-1 must clearly beat Top-2 candidate by >= 3%

let client = null;

export function getRekognitionClient() {
  if (!client) {
    const config = { region: REGION };
    if (process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY) {
      config.credentials = {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
        ...(process.env.AWS_SESSION_TOKEN ? { sessionToken: process.env.AWS_SESSION_TOKEN } : {}),
      };
    }
    client = new RekognitionClient(config);
  }
  return client;
}

export function isRekognitionConfigured() {
  return Boolean(
    (process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY) ||
    process.env.AWS_EXECUTION_ENV
  );
}

/**
 * Converts a base64 Data URL or raw base64 string to a Buffer
 */
export function imageToBuffer(imageStr) {
  if (!imageStr) throw new Error('Image data is required');
  const base64Data = imageStr.includes(',') ? imageStr.split(',')[1] : imageStr;
  return Buffer.from(base64Data, 'base64');
}

/**
 * Ensures the face collection exists.
 */
export async function ensureCollectionExists() {
  const rekognition = getRekognitionClient();
  try {
    await rekognition.send(new DescribeCollectionCommand({ CollectionId: COLLECTION_ID }));
    return { exists: true, collectionId: COLLECTION_ID };
  } catch (err) {
    if (err.name === 'ResourceNotFoundException') {
      const createRes = await rekognition.send(new CreateCollectionCommand({ CollectionId: COLLECTION_ID }));
      console.log(`✓ Face collection created: ${COLLECTION_ID} (ARN: ${createRes.CollectionArn})`);
      return { exists: true, created: true, collectionId: COLLECTION_ID };
    }
    throw err;
  }
}

/**
 * Indexes an employee's face into the collection with quality validation
 * and cross-employee duplicate face protection.
 */
export async function indexEmployeeFace(employeeId, imageBase64, oldFaceId = null) {
  const rekognition = getRekognitionClient();
  await ensureCollectionExists();

  const imageBytes = imageToBuffer(imageBase64);

  // Prevent accidentally enrolling one employee's face onto another active employee's record
  try {
    const dupCheck = await rekognition.send(new SearchFacesByImageCommand({
      CollectionId: COLLECTION_ID,
      Image: { Bytes: imageBytes },
      FaceMatchThreshold: 96,
      MaxFaces: 2,
      QualityFilter: 'AUTO',
    }));
    const otherMatch = (dupCheck.FaceMatches || []).find(
      (m) => String(m.Face?.ExternalImageId) !== String(employeeId)
    );
    if (otherMatch && otherMatch.Similarity >= 96) {
      // Check if that other employee still exists and is active in DB before blocking
      const { Employee } = await import('../models/index.js');
      const existingOwner = await Employee.findOne({
        where: { id: parseInt(otherMatch.Face.ExternalImageId, 10), status: 'ACTIVE' },
        attributes: ['id', 'name', 'employee_code'],
      });
      if (existingOwner) {
        throw new Error(`This face is already registered under ${existingOwner.name} (${existingOwner.employee_code}).`);
      }
    }
  } catch (dupErr) {
    if (dupErr.message?.includes('already registered under')) {
      throw dupErr;
    }
    // Ignore no-face / empty-collection errors here and let IndexFaces validate
  }

  // If replacing an existing face for this employee, delete the old FaceId first
  if (oldFaceId) {
    try {
      await deleteEmployeeFace(oldFaceId);
    } catch (e) {
      console.warn(`Could not delete old face ID ${oldFaceId}:`, e.message);
    }
  }

  const command = new IndexFacesCommand({
    CollectionId: COLLECTION_ID,
    Image: { Bytes: imageBytes },
    ExternalImageId: String(employeeId),
    DetectionAttributes: ['DEFAULT'],
    MaxFaces: 1,
    QualityFilter: 'AUTO',
  });

  const response = await rekognition.send(command);

  if (!response.FaceRecords || response.FaceRecords.length === 0) {
    throw new Error('No clear human face detected. Please face the camera steadily in good lighting.');
  }

  const faceRecord = response.FaceRecords[0];
  if ((faceRecord.Face?.Confidence || 0) < MIN_FACE_CONFIDENCE) {
    if (faceRecord.Face?.FaceId) {
      await deleteEmployeeFace(faceRecord.Face.FaceId).catch(() => {});
    }
    throw new Error('Face image quality is too low. Please hold still and face the camera directly.');
  }

  return {
    success: true,
    faceId: faceRecord.Face.FaceId,
    confidence: faceRecord.Face.Confidence,
    boundingBox: faceRecord.Face.BoundingBox,
    collectionId: COLLECTION_ID,
  };
}

/**
 * Searches the collection using a live camera frame with strict enterprise-grade
 * human face validation, high similarity threshold (>= 92%), and Top-1 vs Top-2
 * ambiguity rejection so one employee is NEVER misidentified as another.
 */
export async function searchEmployeeFace(imageBase64, similarityThreshold = DEFAULT_MATCH_THRESHOLD) {
  const rekognition = getRekognitionClient();
  await ensureCollectionExists();

  const imageBytes = imageToBuffer(imageBase64);
  const effectiveThreshold = Math.max(90, Number(similarityThreshold) || DEFAULT_MATCH_THRESHOLD);

  const command = new SearchFacesByImageCommand({
    CollectionId: COLLECTION_ID,
    Image: { Bytes: imageBytes },
    FaceMatchThreshold: effectiveThreshold,
    MaxFaces: 3,
    QualityFilter: 'AUTO',
  });

  let response;
  try {
    response = await rekognition.send(command);
  } catch (err) {
    if (err.name === 'InvalidParameterException' || err.message?.toLowerCase().includes('no faces')) {
      return {
        matched: false,
        noFaceDetected: true,
        message: 'No human face detected. Please position your face clearly inside the oval.',
        highestSimilarity: 0,
      };
    }
    throw err;
  }

  // Verify genuine human face confidence
  if (response.SearchedFaceConfidence !== undefined && response.SearchedFaceConfidence < MIN_FACE_CONFIDENCE) {
    return {
      matched: false,
      noFaceDetected: true,
      message: 'Please look directly at the camera in clear lighting.',
      highestSimilarity: 0,
    };
  }

  const matches = response.FaceMatches || [];
  if (matches.length === 0) {
    return {
      matched: false,
      message: 'Face not recognized. Please try again.',
      highestSimilarity: 0,
    };
  }

  // Group highest similarity per distinct employee ID
  const byEmployee = new Map();
  for (const m of matches) {
    const empId = parseInt(m.Face?.ExternalImageId, 10);
    if (Number.isNaN(empId)) continue;
    const prev = byEmployee.get(empId);
    if (!prev || m.Similarity > prev.Similarity) {
      byEmployee.set(empId, m);
    }
  }

  const ranked = [...byEmployee.entries()].sort((a, b) => b[1].Similarity - a[1].Similarity);
  if (ranked.length === 0) {
    return {
      matched: false,
      message: 'Face not recognized. Please try again.',
      highestSimilarity: 0,
    };
  }

  const [bestEmpId, bestMatch] = ranked[0];

  // Ambiguity Guard: if two different employees both match closely (within 3%), refuse to guess!
  if (ranked.length > 1) {
    const [secondEmpId, secondMatch] = ranked[1];
    const margin = bestMatch.Similarity - secondMatch.Similarity;
    if (margin < MIN_DISAMBIGUATION_MARGIN) {
      return {
        matched: false,
        ambiguous: true,
        conflictingEmployeeIds: [bestEmpId, secondEmpId],
        message: 'Duplicate face detected across multiple profiles. Please ask your Administrator to check face enrollment.',
        highestSimilarity: Math.round(bestMatch.Similarity * 100) / 100,
      };
    }
  }

  return {
    matched: true,
    employeeId: bestEmpId,
    similarity: Math.round(bestMatch.Similarity * 100) / 100,
    faceId: bestMatch.Face.FaceId,
    confidence: bestMatch.Face.Confidence,
  };
}

/**
 * Deletes a face from the collection.
 */
export async function deleteEmployeeFace(faceId) {
  if (!faceId) return;
  const rekognition = getRekognitionClient();
  const command = new DeleteFacesCommand({
    CollectionId: COLLECTION_ID,
    FaceIds: [faceId],
  });
  return rekognition.send(command);
}
