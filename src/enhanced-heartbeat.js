/**
 * EnhancedHeartbeat - 增强型心跳管理
 * 借鉴 Control Center task-heartbeat.ts
 */

class EnhancedHeartbeat {
  constructor(options = {}) {
    this.intervalMs = options.intervalMs || 30000;
    this.timeoutMs = options.timeoutMs || 60000;
    this.maxMissed = options.maxMissed || 3;
    this.missedCount = 0;
    this.lastPong = Date.now();
    this.timer = null;
    this.ws = null;
    this.onTimeout = options.onTimeout || (() => {});
    this.onHealthy = options.onHealthy || (() => {});
    this.onMissed = options.onMissed || (() => {});
  }

  start(ws) {
    this.ws = ws;
    this.lastPong = Date.now();
    this.missedCount = 0;
    
    if (this.timer) {
      clearInterval(this.timer);
    }
    
    this.timer = setInterval(() => {
      const timeSinceLastPong = Date.now() - this.lastPong;
      
      if (timeSinceLastPong > this.timeoutMs) {
        this.missedCount++;
        console.warn(`[Heartbeat] Missed ping, count: ${this.missedCount}, timeSince: ${timeSinceLastPong}ms`);
        
        this.onMissed(this.missedCount, timeSinceLastPong);
        
        if (this.missedCount >= this.maxMissed) {
          console.error('[Heartbeat] Max missed reached, triggering timeout');
          this.onTimeout();
          this.stop();
          return;
        }
      }
      
      if (this.ws && this.ws.readyState === 1) {
        try {
          this.ws.ping();
        } catch (e) {
          console.error('[Heartbeat] Ping failed:', e.message);
        }
      }
    }, this.intervalMs);
    
    console.log(`[Heartbeat] Started with interval=${this.intervalMs}ms, timeout=${this.timeoutMs}ms, maxMissed=${this.maxMissed}`);
  }

  onPong() {
    const wasUnhealthy = this.missedCount > 0;
    this.lastPong = Date.now();
    
    if (wasUnhealthy) {
      console.log(`[Heartbeat] Connection restored after ${this.missedCount} missed pings`);
      this.onHealthy();
    }
    
    this.missedCount = 0;
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    console.log('[Heartbeat] Stopped');
  }

  getStatus() {
    return {
      lastPong: this.lastPong,
      missedCount: this.missedCount,
      healthy: this.missedCount < this.maxMissed,
      timeSinceLastPong: Date.now() - this.lastPong,
      isRunning: this.timer !== null
    };
  }

  reset() {
    this.lastPong = Date.now();
    this.missedCount = 0;
  }
}

module.exports = { EnhancedHeartbeat };
