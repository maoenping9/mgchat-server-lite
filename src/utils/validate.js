function validateRequired(obj, fields) {
  const missing = fields.filter(f => !obj || obj[f] === undefined || obj[f] === null || obj[f] === '');
  return missing.length > 0 ? `Missing required fields: ${missing.join(', ')}` : null;
}

function isValidId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 256;
}

function isValidMessage(message) {
  return typeof message === 'string' && message.length > 0 && message.length <= 100000;
}

module.exports = { validateRequired, isValidId, isValidMessage };
