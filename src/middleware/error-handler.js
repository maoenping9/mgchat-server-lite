const { log } = require('../utils/logger');

function handleError(res, error, context = '') {
  log('ERROR', `${context}: ${error.message}`, { stack: error.stack });
  
  const statusCode = error.statusCode || 500;
  const message = error.isOperational ? error.message : 'Internal Server Error';
  
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    success: false,
    error: message,
    timestamp: new Date().toISOString()
  }));
}

function createError(message, statusCode = 500, isOperational = true) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.isOperational = isOperational;
  return error;
}

function asyncHandler(fn) {
  return (req, res, ...args) => {
    Promise.resolve(fn(req, res, ...args)).catch(error => {
      handleError(res, error, 'AsyncHandler');
    });
  };
}

module.exports = { handleError, createError, asyncHandler };
