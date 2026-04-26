const fetch = require('node-fetch').default || require('node-fetch');
const evolutionConfig = require('../config/evolution-config');

class FeishuPoller {
  constructor(config = {}) {
    this.config = { ...evolutionConfig.feishu, ...config };
    this.appId = this.config.appId;
    this.appSecret = this.config.appSecret;
    this.chatId = this.config.approvalUserId;
    this.accessToken = null;
    this.tokenExpiresAt = 0;
    this.pollInterval = null;
    this.lastMessageTime = Date.now();
    this.messageHandlers = new Map();
  }

  async getAccessToken() {
    if (this.accessToken && Date.now() < this.tokenExpiresAt) {
      return this.accessToken;
    }

    const response = await fetch('https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        app_id: this.appId,
        app_secret: this.appSecret
      })
    });

    const data = await response.json();
    
    if (data.code === 0) {
      this.accessToken = data.tenant_access_token;
      this.tokenExpiresAt = Date.now() + (data.expire - 300) * 1000;
      return this.accessToken;
    }
    
    throw new Error(`Failed to get token: ${data.msg}`);
  }

  async getChatMessages(pageSize = 20) {
    const token = await this.getAccessToken();
    
    const response = await fetch(`https://open.feishu.cn/open-apis/im/v1/messages?container_id_type=chat&container_id=${this.chatId}&page_size=${pageSize}`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      }
    });

    const data = await response.json();
    
    if (data.code === 0) {
      return data.data?.items || [];
    }
    
    throw new Error(`Failed to get messages: ${data.msg}`);
  }

  parseApprovalCommand(message) {
    const text = message.body?.content || '';
    
    try {
      const content = JSON.parse(text);
      const msgText = content.text || '';
      
      const approveMatch = msgText.match(/^(批准|approve|✅|同意)\s*(\S+)?/i);
      if (approveMatch) {
        return {
          action: 'approve',
          directionId: approveMatch[2] || null,
          rawText: msgText
        };
      }
      
      const rejectMatch = msgText.match(/^(拒绝|reject|❌|不同意)\s*(\S+)?/i);
      if (rejectMatch) {
        return {
          action: 'reject',
          directionId: rejectMatch[2] || null,
          rawText: msgText
        };
      }
      
      const statusMatch = msgText.match(/^(状态|status|查看)/i);
      if (statusMatch) {
        return {
          action: 'status',
          rawText: msgText
        };
      }
      
      const helpMatch = msgText.match(/^(帮助|help|\?)/i);
      if (helpMatch) {
        return {
          action: 'help',
          rawText: msgText
        };
      }
      
      return null;
    } catch {
      return null;
    }
  }

  onMessage(handler) {
    const id = Date.now().toString();
    this.messageHandlers.set(id, handler);
    return id;
  }

  removeHandler(id) {
    this.messageHandlers.delete(id);
  }

  async startPolling(intervalMs = 10000) {
    if (this.pollInterval) {
      this.stopPolling();
    }

    console.log(`[FeishuPoller] Starting polling every ${intervalMs}ms`);

    this.pollInterval = setInterval(async () => {
      try {
        const messages = await this.getChatMessages(10);
        
        for (const msg of messages.reverse()) {
          const msgTime = parseInt(msg.create_time);
          
          if (msgTime > this.lastMessageTime) {
            this.lastMessageTime = msgTime;
            
            if (msg.sender?.sender_type !== 'app') {
              const command = this.parseApprovalCommand(msg);
              
              if (command) {
                console.log('[FeishuPoller] Command received:', command);
                
                for (const handler of this.messageHandlers.values()) {
                  await handler(command, msg);
                }
              }
            }
          }
        }
      } catch (error) {
        console.error('[FeishuPoller] Polling error:', error.message);
      }
    }, intervalMs);
  }

  stopPolling() {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
      console.log('[FeishuPoller] Stopped polling');
    }
  }
}

module.exports = { FeishuPoller };
