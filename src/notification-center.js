/**
 * NotificationCenter - 通知中心
 * 支持策略化分发
 */

class NotificationCenter {
  constructor(options = {}) {
    this.notifications = [];
    this.maxNotifications = options.maxNotifications || 1000;
    this.policies = new Map();
    this.subscribers = new Map();
    this.wsBroadcast = null;
  }

  setWsBroadcast(fn) {
    this.wsBroadcast = fn;
  }

  subscribe(userId, callback) {
    if (!this.subscribers.has(userId)) {
      this.subscribers.set(userId, []);
    }
    this.subscribers.get(userId).push(callback);
    
    return () => {
      const callbacks = this.subscribers.get(userId);
      const idx = callbacks.indexOf(callback);
      if (idx >= 0) callbacks.splice(idx, 1);
    };
  }

  notify(notification) {
    const record = {
      id: `notif-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      timestamp: Date.now(),
      type: notification.type || 'info',
      title: notification.title || '',
      message: notification.message || '',
      level: notification.level || 'info',
      clawId: notification.clawId || null,
      agentId: notification.agentId || null,
      data: notification.data || {},
      read: false,
      recipients: notification.recipients || [],
      persistent: notification.persistent || false
    };
    
    this.notifications.push(record);
    
    if (this.notifications.length > this.maxNotifications) {
      const removed = this.notifications.shift();
    }
    
    this._dispatch(record);
    
    return record;
  }

  _dispatch(notification) {
    const policy = this.policies.get(notification.type);
    
    if (policy?.broadcast || notification.recipients.length === 0) {
      for (const [userId, callbacks] of this.subscribers) {
        for (const callback of callbacks) {
          try {
            callback(notification);
          } catch (e) {
            console.error('[NotificationCenter] Dispatch error:', e);
          }
        }
      }
      
      if (this.wsBroadcast) {
        try {
          this.wsBroadcast({
            type: 'notification',
            notification
          });
        } catch (e) {
          console.error('[NotificationCenter] WS broadcast error:', e);
        }
      }
    } else {
      for (const userId of notification.recipients) {
        const callbacks = this.subscribers.get(userId);
        if (callbacks) {
          for (const callback of callbacks) {
            try {
              callback(notification);
            } catch (e) {
              console.error('[NotificationCenter] Dispatch error:', e);
            }
          }
        }
      }
    }
  }

  setPolicy(type, policy) {
    this.policies.set(type, {
      broadcast: policy.broadcast || false,
      persist: policy.persist !== false,
      ttl: policy.ttl || 86400000,
      maxPerHour: policy.maxPerHour || 100
    });
  }

  markRead(notificationId, userId) {
    const notification = this.notifications.find(n => n.id === notificationId);
    if (notification) {
      notification.read = true;
      notification.readAt = Date.now();
      notification.readBy = userId;
      return true;
    }
    return false;
  }

  markAllRead(userId) {
    let count = 0;
    for (const n of this.notifications) {
      if (!n.read && (n.recipients.length === 0 || n.recipients.includes(userId))) {
        n.read = true;
        n.readAt = Date.now();
        n.readBy = userId;
        count++;
      }
    }
    return count;
  }

  getUnread(userId) {
    return this.notifications.filter(n => 
      !n.read && (n.recipients.length === 0 || n.recipients.includes(userId))
    );
  }

  getUnreadCount(userId) {
    return this.notifications.filter(n => 
      !n.read && (n.recipients.length === 0 || n.recipients.includes(userId))
    ).length;
  }

  getHistory(options = {}) {
    let results = this.notifications;
    
    if (options.type) {
      results = results.filter(n => n.type === options.type);
    }
    if (options.level) {
      results = results.filter(n => n.level === options.level);
    }
    if (options.clawId) {
      results = results.filter(n => n.clawId === options.clawId);
    }
    if (options.unreadOnly) {
      results = results.filter(n => !n.read);
    }
    if (options.since) {
      results = results.filter(n => n.timestamp >= options.since);
    }
    
    results.sort((a, b) => b.timestamp - a.timestamp);
    
    if (options.limit) {
      results = results.slice(0, options.limit);
    }
    
    return results;
  }

  delete(notificationId) {
    const idx = this.notifications.findIndex(n => n.id === notificationId);
    if (idx >= 0) {
      this.notifications.splice(idx, 1);
      return true;
    }
    return false;
  }

  clear() {
    this.notifications = [];
    console.log('[NotificationCenter] Cleared all notifications');
  }

  cleanup(ttl = 86400000) {
    const cutoff = Date.now() - ttl;
    const before = this.notifications.length;
    this.notifications = this.notifications.filter(n => 
      n.persistent || n.timestamp >= cutoff
    );
    const removed = before - this.notifications.length;
    if (removed > 0) {
      console.log(`[NotificationCenter] Cleaned up ${removed} old notifications`);
    }
    return removed;
  }

  getStats() {
    const stats = {
      total: this.notifications.length,
      unread: 0,
      byLevel: {},
      byType: {}
    };
    
    for (const n of this.notifications) {
      if (!n.read) stats.unread++;
      stats.byLevel[n.level] = (stats.byLevel[n.level] || 0) + 1;
      stats.byType[n.type] = (stats.byType[n.type] || 0) + 1;
    }
    
    return stats;
  }
}

module.exports = { NotificationCenter };
