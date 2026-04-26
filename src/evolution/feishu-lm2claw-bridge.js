const Lark = require('@larksuiteoapi/node-sdk');
const evolutionConfig = require('../config/evolution-config');
const https = require('https');
const http = require('http');

class FeishuLM2ClawBridge {
  constructor(config = {}) {
    this.config = { ...evolutionConfig.feishu, ...config };
    this.appId = this.config.appId;
    this.appSecret = this.config.appSecret;
    this.chatId = this.config.approvalUserId;
    this.webhookUrl = this.config.webhookUrl;
    this.client = null;
    this.wsClient = null;
    this.lm2clawHandler = null;
    this.messageHandlers = new Map();
    this.agents = new Map();
    this.defaultAgent = null;
    this.chatAgents = new Map();
  }

  async sendWebhookMessage(text) {
    if (!this.webhookUrl) {
      console.log('[FeishuBridge] No webhook URL configured');
      return { success: false, error: 'No webhook URL' };
    }
    
    return new Promise((resolve) => {
      const url = new URL(this.webhookUrl);
      const data = JSON.stringify({
        msg_type: 'text',
        content: { text }
      });
      
      const options = {
        hostname: url.hostname,
        port: url.port || 443,
        path: url.pathname,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(data)
        }
      };
      
      const protocol = url.protocol === 'https:' ? https : http;
      
      const req = protocol.request(options, (res) => {
        let body = '';
        res.on('data', chunk => body += chunk);
        res.on('end', () => {
          console.log('[FeishuBridge] Webhook response:', res.statusCode, body);
          resolve({ success: res.statusCode === 200, statusCode: res.statusCode, body });
        });
      });
      
      req.on('error', (e) => {
        console.error('[FeishuBridge] Webhook error:', e.message);
        resolve({ success: false, error: e.message });
      });
      
      req.write(data);
      req.end();
    });
  }

  setLM2ClawHandler(handler) {
    this.lm2clawHandler = handler;
    console.log('[FeishuBridge] LM2Claw handler set');
  }

  registerAgent(agentId, agentConfig) {
    this.agents.set(agentId, agentConfig);
    console.log(`[FeishuBridge] Agent registered: ${agentId}`);
  }

  setDefaultAgent(agentId) {
    if (this.agents.has(agentId)) {
      this.defaultAgent = agentId;
      console.log(`[FeishuBridge] Default agent set: ${agentId}`);
    }
  }

  connect() {
    console.log('[FeishuBridge] Initializing...');
    console.log('[FeishuBridge] Chat ID:', this.chatId);
    
    const baseConfig = {
      appId: this.appId,
      appSecret: this.appSecret
    };
    
    this.client = new Lark.Client(baseConfig);
    
    this.wsClient = new Lark.WSClient({
      ...baseConfig,
      loggerLevel: Lark.LoggerLevel.info
    });
    
    this.wsClient.start({
      eventDispatcher: new Lark.EventDispatcher({}).register({
        'im.message.receive_v1': async (data) => {
          await this._handleMessage(data);
        }
      })
    });
    
    console.log('[FeishuBridge] Connected');
  }

  async _handleMessage(data) {
    try {
      const { message } = data;
      
      if (!message) return;
      
      if (message.sender?.sender_type === 'app') {
        console.log('[FeishuBridge] Ignoring own message');
        return;
      }
      
      const senderId = message.sender?.sender_id?.user_id || 
                       message.sender?.sender_id?.open_id || 
                       message.sender?.sender_id?.union_id ||
                       'user_' + Date.now();
      
      const content = JSON.parse(message.content || '{}');
      const rawText = content.text || '';
      const chatId = message.chat_id;
      const msgType = message.message_type;
      
      if (!rawText.trim()) {
        console.log('[FeishuBridge] Ignoring empty message');
        return;
      }
      
      const { text, mentionedAgents } = this._parseMentions(rawText, content);
      
      console.log(`[FeishuBridge] Message from ${senderId}: ${text}`);
      if (mentionedAgents.length > 0) {
        console.log(`[FeishuBridge] Mentioned agents: ${mentionedAgents.join(', ')}`);
      }
      
      const command = this._parseCommand(text);
      
      if (command) {
        console.log('[FeishuBridge] Command:', command);
        
        for (const handler of this.messageHandlers.values()) {
          await handler(command, { senderId, chatId, message });
        }
        return;
      }
      
      const agentId = mentionedAgents[0] || this.chatAgents.get(chatId) || this.defaultAgent;
      
      if (agentId && this.agents.has(agentId)) {
        console.log(`[FeishuBridge] Routing to agent: ${agentId}`);
        const agent = this.agents.get(agentId);
        
        if (agent.handler) {
          const response = await agent.handler(text, {
            source: 'feishu',
            senderId,
            chatId,
            msgType,
            agentId
          });
          
          if (response && response.content) {
            await this.sendMessage(response.content);
          }
        }
        return;
      }
      
      if (this.lm2clawHandler) {
        console.log('[FeishuBridge] Forwarding to LM2Claw...');
        
        const response = await this.lm2clawHandler.handleMessage(text, {
          source: 'feishu',
          senderId,
          chatId,
          msgType
        });
        
        if (response && response.content) {
          await this.sendMessage(response.content);
        }
      }
      
    } catch (error) {
      console.error('[FeishuBridge] Handle error:', error.message);
    }
  }

  _parseMentions(text, content) {
    let cleanText = text;
    const mentionedAgents = [];
    
    if (content.mentions && Array.isArray(content.mentions)) {
      for (const mention of content.mentions) {
        const mentionKey = mention.key || mention.id || '';
        const mentionName = mention.name || mention.id || '';
        
        if (mentionKey) {
          cleanText = cleanText.replace(new RegExp(`@${mentionKey}`, 'g'), '').trim();
          cleanText = cleanText.replace(new RegExp(`@${mentionName}`, 'g'), '').trim();
        }
        
        if (mention.id && this.agents.has(mention.id)) {
          mentionedAgents.push(mention.id);
        }
        
        if (mention.name && this.agents.has(mention.name)) {
          mentionedAgents.push(mention.name);
        }
      }
    }
    
    const agentMentionMatch = cleanText.match(/@(\w+)/g);
    if (agentMentionMatch) {
      for (const match of agentMentionMatch) {
        const agentName = match.substring(1);
        if (this.agents.has(agentName)) {
          mentionedAgents.push(agentName);
          cleanText = cleanText.replace(match, '').trim();
        }
      }
    }
    
    return { text: cleanText, mentionedAgents };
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
      return { action: 'approve', directionId: approveMatch[2] || null, rawText: trimmed };
    }
    
    const rejectMatch = trimmed.match(/^(拒绝|reject|❌|不同意)\s*(\S+)?/i);
    if (rejectMatch) {
      return { action: 'reject', directionId: rejectMatch[2] || null, rawText: trimmed };
    }
    
    const statusMatch = trimmed.match(/^(状态|status|查看)$/i);
    if (statusMatch) {
      return { action: 'status', rawText: trimmed };
    }
    
    if (trimmed === '?' || trimmed === '？') {
      return { action: 'help', rawText: trimmed };
    }
    
    const helpMatch = trimmed.match(/^(帮助|help)$/i);
    if (helpMatch) {
      return { action: 'help', rawText: trimmed };
    }
    
    if (trimmed === '*znt' || trimmed === '*ZNT') {
      return { action: 'list_agents', rawText: trimmed };
    }
    
    const agentListMatch = trimmed.match(/^(智能体|agents|列表)$/i);
    if (agentListMatch) {
      return { action: 'list_agents', rawText: trimmed };
    }
    
    const switchAgentMatch = trimmed.match(/^(切换|switch)\s+(\S+)/i);
    if (switchAgentMatch) {
      return { action: 'switch_agent', agentId: switchAgentMatch[2], rawText: trimmed };
    }
    
    return null;
  }

  async sendMessage(text) {
    if (this.webhookUrl) {
      return this.sendWebhookMessage(text);
    }
    
    if (!this.client || !this.chatId) {
      return { success: false, error: 'Not configured' };
    }
    
    try {
      await this.client.im.v1.message.create({
        params: { receive_id_type: 'chat_id' },
        data: {
          receive_id: this.chatId,
          msg_type: 'text',
          content: JSON.stringify({ text })
        }
      });
      
      console.log('[FeishuBridge] Message sent');
      return { success: true };
    } catch (error) {
      console.error('[FeishuBridge] Send error:', error.message);
      return { success: false, error: error.message };
    }
  }

  async sendApprovalCard(directions) {
    if (!directions || directions.length === 0) {
      return this.sendMessage('暂无待审批的进化方向');
    }
    
    const elements = [
      {
        tag: 'div',
        text: {
          tag: 'lark_md',
          content: `**⏰ 审批提醒**\n时间: ${new Date().toLocaleString('zh-CN')}\n待审批: ${directions.length} 个`
        }
      },
      { tag: 'hr' }
    ];
    
    for (let i = 0; i < Math.min(directions.length, 5); i++) {
      const dir = directions[i];
      const cat = evolutionConfig.classification.categories.find(c => c.id === dir.category) || 
        { name: dir.category || '未分类', icon: '📌' };
      
      elements.push({
        tag: 'div',
        text: {
          tag: 'lark_md',
          content: `**${i + 1}. ${dir.title}**\n${cat.icon} ${cat.name}\n来源: ${dir.source || '未知'}`
        }
      });
    }
    
    elements.push({ tag: 'hr' });
    elements.push({
      tag: 'div',
      text: {
        tag: 'lark_md',
        content: '回复 **1** 批准第一个 | 回复 **2** 拒绝第一个'
      }
    });
    
    const card = {
      config: { wide_screen_mode: true },
      header: {
        title: { tag: 'plain_text', content: '🔔 进化审批请求' },
        template: 'orange'
      },
      elements
    };
    
    try {
      await this.client.im.v1.message.create({
        params: { receive_id_type: 'chat_id' },
        data: {
          receive_id: this.chatId,
          msg_type: 'interactive',
          content: JSON.stringify(card)
        }
      });
      
      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  getAgentsList() {
    const list = [];
    const seen = new Set();
    for (const [id, agent] of this.agents) {
      if (!seen.has(agent.name)) {
        seen.add(agent.name);
        list.push({
          id,
          name: agent.name || id,
          description: agent.description || ''
        });
      }
    }
    return list;
  }

  connect() {
    console.log('[FeishuBridge] Initializing...');
    console.log('[FeishuBridge] Chat ID:', this.chatId);
    
    const baseConfig = {
      appId: this.appId,
      appSecret: this.appSecret
    };
    
    this.client = new Lark.Client(baseConfig);
    
    this.wsClient = new Lark.WSClient({
      ...baseConfig,
      loggerLevel: Lark.LoggerLevel.info
    });
    
    this.wsClient.start({
      eventDispatcher: new Lark.EventDispatcher({}).register({
        'im.message.receive_v1': async (data) => {
          await this._handleMessage(data);
        }
      })
    });
    
    console.log('[FeishuBridge] Connected');
  }

  onCommand(handler) {
    const id = Date.now().toString();
    this.messageHandlers.set(id, handler);
    return id;
  }

  disconnect() {
    if (this.wsClient) {
      this.wsClient.stop();
      this.wsClient = null;
    }
    console.log('[FeishuBridge] Disconnected');
  }
}

module.exports = { FeishuLM2ClawBridge };
