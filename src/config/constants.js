const path = require('path');

const PORT = parseInt(process.env.PORT || '8015', 10);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_PATH = process.env.DATA_PATH || '/mnt/mep/mgchat/storage-lite';
const LOG_LEVEL = process.env.LOG_LEVEL || 'INFO';

const HEARTBEAT_INTERVAL = parseInt(process.env.HEARTBEAT_INTERVAL || '30000', 10);
const HEARTBEAT_TIMEOUT = parseInt(process.env.HEARTBEAT_TIMEOUT || '60000', 10);
const IRONCLAW_SESSION_TIMEOUT = parseInt(process.env.IRONCLAW_SESSION_TIMEOUT || '300000', 10);
const SHUTDOWN_TIMEOUT = parseInt(process.env.SHUTDOWN_TIMEOUT || '30000', 10);

const OPENVIKING_API_URL = process.env.OPENVIKING_API_URL || 'http://localhost:9622';
const GATEWAY_URL = process.env.GATEWAY_URL || 'ws://localhost:8765';

const MAX_UPLOAD_SIZE = parseInt(process.env.MAX_UPLOAD_SIZE || '104857600', 10);
const MAX_HISTORY_LENGTH = parseInt(process.env.MAX_HISTORY_LENGTH || '100', 10);

module.exports = {
  PORT,
  HOST,
  DATA_PATH,
  LOG_LEVEL,
  HEARTBEAT_INTERVAL,
  HEARTBEAT_TIMEOUT,
  IRONCLAW_SESSION_TIMEOUT,
  SHUTDOWN_TIMEOUT,
  OPENVIKING_API_URL,
  GATEWAY_URL,
  MAX_UPLOAD_SIZE,
  MAX_HISTORY_LENGTH,
  PATHS: {
    DATA: DATA_PATH,
    UPLOADS: path.join(DATA_PATH, 'uploads'),
    SKILLS: path.join(DATA_PATH, 'skills'),
    HISTORIES: path.join(DATA_PATH, 'histories'),
    GROUPS: path.join(DATA_PATH, 'groups'),
    CONFIG: path.join(DATA_PATH, 'config')
  }
};
