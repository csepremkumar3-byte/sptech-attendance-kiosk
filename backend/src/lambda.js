import serverlessExpress from '@codegenie/serverless-express';
import { app } from './server.js';
import sequelize from './config/database.js';

let serverlessExpressInstance = null;
let isInitialized = false;

const BINARY_CONTENT_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/octet-stream',
  'application/zip',
  'image/*',
  'font/*',
];

async function setupLambda(event, context) {
  if (!isInitialized) {
    try {
      await sequelize.authenticate();
      isInitialized = true;
      console.log('✓ AWS Lambda connected to database (fast startup)');
    } catch (err) {
      console.error('Lambda DB connection error:', err);
    }
  }
  serverlessExpressInstance = serverlessExpress({
    app,
    binarySettings: {
      contentTypes: BINARY_CONTENT_TYPES,
    },
  });
  return serverlessExpressInstance(event, context);
}

export const handler = async (event, context) => {
  if (serverlessExpressInstance) {
    return serverlessExpressInstance(event, context);
  }
  return setupLambda(event, context);
};
