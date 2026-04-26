class GatewayReconnectStrategy {
  constructor(options = {}) {
    this.maxRetries = options.maxRetries || 5;
    this.baseDelay = options.baseDelay || 1000;
    this.maxDelay = options.maxDelay || 30000;
    this.jitterFactor = options.jitterFactor || 0.3;
    this.retryCount = 0;
    this.lastError = null;
    this.state = 'disconnected';
    this.lastReconnectAttempt = null;
    this.successfulReconnects = 0;
    this.failedReconnects = 0;
    
    this.onStateChange = options.onStateChange || (() => {});
    this.onReconnectAttempt = options.onReconnectAttempt || (() => {});
    
    this.transportErrors = [
      'ECONNREFUSED',
      'ECONNRESET',
      'ETIMEDOUT',
      'ENOTFOUND',
      'EHOSTUNREACH',
      'ENETUNREACH',
      'EPIPE',
      'WebSocket closed',
      'Heartbeat timeout',
      'Connection lost',
      'Socket hang up'
    ];
  }

  shouldReconnect(error) {
    const errorMessage = error?.message || '';
    const errorCode = error?.code || '';
    
    const isTransportError = this.transportErrors.some(e => 
      errorMessage.includes(e) || errorCode === e
    );
    
    if (isTransportError) {
      this.lastError = error;
      console.log(`[ReconnectStrategy] Transport error detected: ${errorMessage}`);
      return true;
    }
    
    console.log(`[ReconnectStrategy] Non-transport error, not reconnecting: ${errorMessage}`);
    return false;
  }

  canRetry() {
    return this.retryCount < this.maxRetries;
  }

  calculateDelay() {
    const exponentialDelay = this.baseDelay * Math.pow(2, this.retryCount);
    const cappedDelay = Math.min(exponentialDelay, this.maxDelay);
    const jitter = cappedDelay * this.jitterFactor * (Math.random() * 2 - 1);
    const finalDelay = Math.round(cappedDelay + jitter);
    return Math.max(0, finalDelay);
  }

  async attemptReconnect(connectFn) {
    if (!this.canRetry()) {
      this.state = 'failed';
      this.failedReconnects++;
      this.onStateChange(this.state, { 
        retries: this.retryCount, 
        maxRetries: this.maxRetries,
        lastError: this.lastError?.message 
      });
      console.log(`[ReconnectStrategy] Max retries (${this.maxRetries}) reached`);
      return { success: false, reason: 'max_retries_exceeded' };
    }

    this.retryCount++;
    this.state = 'reconnecting';
    this.lastReconnectAttempt = Date.now();
    
    const delay = this.calculateDelay();
    
    console.log(`[ReconnectStrategy] Attempt ${this.retryCount}/${this.maxRetries} in ${delay}ms`);
    this.onStateChange(this.state, { attempt: this.retryCount, delay });
    this.onReconnectAttempt(this.retryCount, delay);
    
    await new Promise(resolve => setTimeout(resolve, delay));
    
    try {
      await connectFn();
      this.onReconnectSuccess();
      return { success: true };
    } catch (error) {
      this.lastError = error;
      console.error(`[ReconnectStrategy] Attempt ${this.retryCount} failed:`, error.message);
      return { success: false, error };
    }
  }

  onReconnectSuccess() {
    this.retryCount = 0;
    this.lastError = null;
    this.state = 'connected';
    this.successfulReconnects++;
    this.onStateChange(this.state, { successfulReconnects: this.successfulReconnects });
    console.log('[ReconnectStrategy] Reconnected successfully');
  }

  onDisconnect() {
    this.state = 'disconnected';
    this.onStateChange(this.state, {});
  }

  reset() {
    this.retryCount = 0;
    this.lastError = null;
    this.state = 'disconnected';
    console.log('[ReconnectStrategy] Reset');
  }

  getState() {
    return {
      state: this.state,
      retryCount: this.retryCount,
      maxRetries: this.maxRetries,
      canRetry: this.canRetry(),
      lastError: this.lastError?.message || null,
      lastReconnectAttempt: this.lastReconnectAttempt,
      nextDelay: this.canRetry() ? this.calculateDelay() : null,
      successfulReconnects: this.successfulReconnects,
      failedReconnects: this.failedReconnects
    };
  }

  addTransportError(errorType) {
    if (!this.transportErrors.includes(errorType)) {
      this.transportErrors.push(errorType);
    }
  }

  removeTransportError(errorType) {
    const idx = this.transportErrors.indexOf(errorType);
    if (idx >= 0) {
      this.transportErrors.splice(idx, 1);
    }
  }
}

module.exports = { GatewayReconnectStrategy };
