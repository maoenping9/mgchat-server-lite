const crypto = require('crypto');

class DevicePairingSecurity {
  constructor(options = {}) {
    this.pendingPairings = new Map();
    this.usedCodes = new Map();
    this.codeTTL = options.codeTTL || 60000;
    this.codeLength = options.codeLength || 6;
    this.maxPending = options.maxPending || 10;
    this.usedCodeRetention = options.usedCodeRetention || 3600000;
  }

  generatePairingRequest(deviceInfo = {}) {
    this._cleanup();
    
    if (this.pendingPairings.size >= this.maxPending) {
      return { success: false, error: 'Too many pending pairing requests' };
    }
    
    const pairingId = crypto.randomBytes(16).toString('hex');
    const code = this._generateCode();
    
    this.pendingPairings.set(pairingId, {
      code,
      createdAt: Date.now(),
      expiresAt: Date.now() + this.codeTTL,
      status: 'pending',
      deviceInfo: {
        ...deviceInfo,
        ip: deviceInfo.ip || null,
        userAgent: deviceInfo.userAgent || null
      }
    });
    
    console.log(`[DevicePairing] Generated pairing request: ${pairingId}`);
    
    return {
      success: true,
      pairingId,
      code,
      expiresAt: Date.now() + this.codeTTL,
      ttl: this.codeTTL
    };
  }

  _generateCode() {
    let code;
    let attempts = 0;
    const maxAttempts = 100;
    
    do {
      code = crypto.randomInt(0, Math.pow(10, this.codeLength))
        .toString()
        .padStart(this.codeLength, '0');
      attempts++;
    } while (this.usedCodes.has(code) && attempts < maxAttempts);
    
    if (attempts >= maxAttempts) {
      throw new Error('Failed to generate unique pairing code');
    }
    
    return code;
  }

  validateCode(pairingId, code) {
    const pairing = this.pendingPairings.get(pairingId);
    
    if (!pairing) {
      console.log(`[DevicePairing] Pairing request not found: ${pairingId}`);
      return { valid: false, error: 'Pairing request not found' };
    }
    
    if (Date.now() > pairing.expiresAt) {
      this.pendingPairings.delete(pairingId);
      console.log(`[DevicePairing] Pairing code expired: ${pairingId}`);
      return { valid: false, error: 'Pairing code expired' };
    }
    
    if (this.usedCodes.has(code)) {
      console.log(`[DevicePairing] Pairing code already used: ${code}`);
      return { valid: false, error: 'Pairing code already used' };
    }
    
    if (pairing.code !== code) {
      console.log(`[DevicePairing] Invalid pairing code: ${code}`);
      return { valid: false, error: 'Invalid pairing code' };
    }
    
    this.usedCodes.set(code, {
      usedAt: Date.now(),
      pairingId
    });
    
    pairing.status = 'validated';
    pairing.validatedAt = Date.now();
    
    console.log(`[DevicePairing] Code validated: ${pairingId}`);
    
    return { valid: true, pairingId };
  }

  confirmPairing(pairingId, deviceInfo = {}) {
    const pairing = this.pendingPairings.get(pairingId);
    
    if (!pairing) {
      return { success: false, error: 'Pairing request not found' };
    }
    
    if (pairing.status !== 'validated') {
      return { success: false, error: 'Pairing not validated' };
    }
    
    pairing.status = 'confirmed';
    pairing.confirmedAt = Date.now();
    pairing.deviceInfo = { ...pairing.deviceInfo, ...deviceInfo };
    
    const deviceId = crypto.randomBytes(16).toString('hex');
    
    this.pendingPairings.delete(pairingId);
    
    console.log(`[DevicePairing] Pairing confirmed: ${pairingId} -> ${deviceId}`);
    
    return {
      success: true,
      deviceId,
      confirmedAt: pairing.confirmedAt
    };
  }

  cancelPairing(pairingId) {
    const pairing = this.pendingPairings.get(pairingId);
    
    if (!pairing) {
      return { success: false, error: 'Pairing request not found' };
    }
    
    this.usedCodes.delete(pairing.code);
    this.pendingPairings.delete(pairingId);
    
    console.log(`[DevicePairing] Pairing cancelled: ${pairingId}`);
    
    return { success: true };
  }

  getPairingStatus(pairingId) {
    const pairing = this.pendingPairings.get(pairingId);
    
    if (!pairing) {
      return null;
    }
    
    return {
      pairingId,
      status: pairing.status,
      createdAt: pairing.createdAt,
      expiresAt: pairing.expiresAt,
      remainingTime: Math.max(0, pairing.expiresAt - Date.now())
    };
  }

  _cleanup() {
    const now = Date.now();
    
    for (const [pairingId, pairing] of this.pendingPairings) {
      if (now > pairing.expiresAt) {
        this.usedCodes.delete(pairing.code);
        this.pendingPairings.delete(pairingId);
        console.log(`[DevicePairing] Cleaned up expired pairing: ${pairingId}`);
      }
    }
    
    for (const [code, info] of this.usedCodes) {
      if (now - info.usedAt > this.usedCodeRetention) {
        this.usedCodes.delete(code);
      }
    }
  }

  getStats() {
    return {
      pending: this.pendingPairings.size,
      maxPending: this.maxPending,
      usedCodes: this.usedCodes.size,
      codeTTL: this.codeTTL
    };
  }

  listPending() {
    return Array.from(this.pendingPairings.entries()).map(([id, pairing]) => ({
      pairingId: id,
      status: pairing.status,
      createdAt: pairing.createdAt,
      expiresAt: pairing.expiresAt
    }));
  }
}

module.exports = { DevicePairingSecurity };
