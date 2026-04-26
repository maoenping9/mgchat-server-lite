const Lark = require('@larksuiteoapi/node-sdk');
const evolutionConfig = require('../config/evolution-config');

class FeishuWebSocket {
  constructor(config = {}) {
    this.config = { ...evolutionConfig.feishu, ...config };
    this.appId = this.config.appId;
    this.appSecret = this.config.appSecret;
    this.chatId = this.config.approvalUserId;
    this.client = null;
    this.wsClient = null;
    this.messageHandlers = new Map();
  }

  connect() {
    console.log('[FeishuWS] Initializing with official SDK...');
    console.log('[FeishuWS] Chat ID:', this.chatId);
    
    const baseConfig = {
      appId: this.appId,
      appSecret: this.appSecret
    };
    
    this.client = new Lark.Client(baseConfig);
    
    this.wsClient = new Lark.WSClient({
      ...baseConfig,
      loggerLevel: Lark.LoggerLevel.debug
    });
    
    this.wsClient.start({
      eventDispatcher: new Lark.EventDispatcher({}).register({
        'im.message.receive_v1': async (data) => {
          console.log('[FeishuWS] Received message event');
          await this._handleMessage(data);
        }
      })
    });
    
    console.log('[FeishuWS] WebSocket client started');
  }

  async sendMessage(text) {
    if (!this.client || !this.chatId) {
      console.error('[FeishuWS] Client not initialized or no chat ID');
      return { success: false, error: 'Not configured' };
    }
    
    try {
      const response = await this.client.im.v1.message.create({
        params: {
          receive_id_type: 'chat_id'
        },
        data: {
          receive_id: this.chatId,
          msg_type: 'text',
          content: JSON.stringify({ text })
        }
      });
      
      console.log('[FeishuWS] Message sent successfully');
      return { success: true, data: response.data };
    } catch (error) {
      console.error('[FeishuWS] Failed to send message:', error.message);
      return { success: false, error: error.message };
    }
  }

  async sendCard(card) {
    if (!this.client || !this.chatId) {
      console.error('[FeishuWS] Client not initialized or no chat ID');
      return { success: false, error: 'Not configured' };
    }
    
    try {
      const response = await this.client.im.v1.message.create({
        params: {
          receive_id_type: 'chat_id'
        },
        data: {
          receive_id: this.chatId,
          msg_type: 'interactive',
          content: JSON.stringify(card)
        }
      });
      
      console.log('[FeishuWS] Card sent successfully');
      return { success: true, data: response.data };
    } catch (error) {
      console.error('[FeishuWS] Failed to send card:', error.message);
      return { success: false, error: error.message };
    }
  }

  async _handleMessage(data) {
    try {
      const { message } = data;
      const content = JSON.parse(message.content || '{}');
      const text = content.text || '';
      const senderId = message.sender?.sender_id?.user_id || 'unknown';
      const chatId = message.chat_id;
      
      console.log(`[FeishuWS] Message from ${senderId} in ${chatId}: ${text}`);
      
      const command = this._parseCommand(text);
      
      if (command) {
        console.log('[FeishuWS] Parsed command:', command);
        
        for (const handler of this.messageHandlers.values()) {
          await handler(command, {
            senderId,
            chatId,
            rawText: text,
            message
          });
        }
      }
    } catch (error) {
      console.error('[FeishuWS] Handle message error:', error.message);
    }
  }

  _parseCommand(text) {
    const trimmed = text.trim();
    
    if (trimmed === '1') {
      return { action: 'approve', directionId: null, rawText: trimmed };
    }
    
    if (trimmed === '2') {
      return { action: 'reject', directionId: null, rawText: trimmed };
    }
    
    const approveMatch = trimmed.match(/^(批准|approve|✅|同意)\s*(\S+)?/i);
    if (approveMatch) {
      return {
        action: 'approve',
        directionId: approveMatch[2] || null,
        rawText: trimmed
      };
    }
    
    const rejectMatch = trimmed.match(/^(拒绝|reject|❌|不同意)\s*(\S+)?/i);
    if (rejectMatch) {
      return {
        action: 'reject',
        directionId: rejectMatch[2] || null,
        rawText: trimmed
      };
    }
    
    const statusMatch = trimmed.match(/^(状态|status|查看)/i);
    if (statusMatch) {
      return { action: 'status', rawText: trimmed };
    }
    
    const helpMatch = trimmed.match(/^(帮助|help|\?)/i);
    if (helpMatch) {
      return { action: 'help', rawText: trimmed };
    }
    
    return null;
  }

  onMessage(handler) {
    const id = Date.now().toString();
    this.messageHandlers.set(id, handler);
    return id;
  }

  removeHandler(id) {
    this.messageHandlers.delete(id);
  }

  disconnect() {
    if (this.wsClient) {
      this.wsClient.stop();
      this.wsClient = null;
    }
    console.log('[FeishuWS] Disconnected');
  }
}

module.exports = { FeishuWebSocket };
