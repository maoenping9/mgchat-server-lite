const fetch = require('node-fetch').default || require('node-fetch');
const evolutionConfig = require('../config/evolution-config');

class FeishuNotifier {
  constructor(config = {}) {
    this.config = { ...evolutionConfig.feishu, ...config };
    this.enabled = this.config.enabled;
    this.webhookUrl = this.config.webhookUrl;
    this.appId = this.config.appId;
    this.appSecret = this.config.appSecret;
    this.approvalUserId = this.config.approvalUserId || 'ou_xxx';
    this.accessToken = null;
    this.tokenExpiresAt = 0;
  }

  async getAccessToken() {
    if (this.accessToken && Date.now() < this.tokenExpiresAt) {
      return this.accessToken;
    }

    try {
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
        console.log('[FeishuNotifier] Access token obtained successfully');
        return this.accessToken;
      } else {
        console.error('[FeishuNotifier] Failed to get access token:', data.msg);
        return null;
      }
    } catch (error) {
      console.error('[FeishuNotifier] Error getting access token:', error.message);
      return null;
    }
  }

  async sendToUser(userId, card) {
    const token = await this.getAccessToken();
    if (!token) {
      return { success: false, error: 'Failed to get access token' };
    }

    const isGroup = userId.startsWith('oc_');
    const receiveIdType = isGroup ? 'chat_id' : 'user_id';

    try {
      const response = await fetch(`https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type=${receiveIdType}`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          receive_id: userId,
          msg_type: 'interactive',
          content: JSON.stringify(card)
        })
      });

      const result = await response.json();
      
      if (result.code === 0) {
        console.log(`[FeishuNotifier] Message sent to ${isGroup ? 'group' : 'user'} successfully`);
        return { success: true, data: result.data };
      } else {
        console.error(`[FeishuNotifier] Failed to send message to ${isGroup ? 'group' : 'user'}:`, result.msg);
        return { success: false, error: result.msg };
      }
    } catch (error) {
      console.error('[FeishuNotifier] Error sending message:', error.message);
      return { success: false, error: error.message };
    }
  }

  async sendWebhookMessage(content) {
    if (!this.enabled || !this.webhookUrl) {
      console.warn('[FeishuNotifier] Feishu notification disabled or webhook URL not configured');
      return { success: false, error: 'Not configured' };
    }

    try {
      const response = await fetch(this.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(content)
      });

      const result = await response.json();
      
      if (result.StatusCode === 0 || result.code === 0) {
        console.log('[FeishuNotifier] Webhook message sent successfully');
        return { success: true };
      } else {
        console.error('[FeishuNotifier] Failed to send webhook message:', result);
        return { success: false, error: result.msg || 'Unknown error' };
      }
    } catch (error) {
      console.error('[FeishuNotifier] Error sending webhook message:', error.message);
      return { success: false, error: error.message };
    }
  }

  async sendTextMessage(text) {
    return this.sendWebhookMessage({
      msg_type: 'text',
      content: { text }
    });
  }

  async sendEvolutionReport(directions) {
    if (!directions || directions.length === 0) {
      return this.sendTextMessage('📊 今日暂无新的进化方向');
    }

    const elements = [
      {
        tag: 'div',
        text: {
          tag: 'lark_md',
          content: `**🚀 LM2Claw 进化报告**\n📅 时间: ${new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}\n📊 发现方向: ${directions.length} 个`
        }
      },
      { tag: 'hr' }
    ];

    for (let i = 0; i < Math.min(directions.length, 10); i++) {
      const dir = directions[i];
      elements.push({
        tag: 'div',
        text: {
          tag: 'lark_md',
          content: `• ${dir.title}\n  来源: ${dir.source || '未知'}`
        }
      });
    }

    return this.sendWebhookMessage({
      msg_type: 'interactive',
      card: {
        header: {
          title: { tag: 'plain_text', content: '🧬 进化方向报告' },
          template: 'blue'
        },
        elements
      }
    });
  }

  async sendApprovalRequest(directions, userId = null) {
    if (!directions || directions.length === 0) {
      return { success: true, message: 'No directions to approve' };
    }

    const targetUserId = userId || this.approvalUserId;
    
    const elements = [
      {
        tag: 'div',
        text: {
          tag: 'lark_md',
          content: `**⏰ 审批提醒**\n当前时间: ${new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}\n待审批方向: ${directions.length} 个`
        }
      },
      { tag: 'hr' }
    ];

    for (let i = 0; i < Math.min(directions.length, 5); i++) {
      const dir = directions[i];
      const categoryConfig = evolutionConfig.classification.categories.find(c => c.id === dir.category) ||
        { name: dir.category || '未分类', icon: '📌' };

      elements.push({
        tag: 'div',
        text: {
          tag: 'lark_md',
          content: `**${i + 1}. ${dir.title}**\n${categoryConfig.icon} ${categoryConfig.name}\n来源: ${dir.source || '未知'}`
        }
      });

      elements.push({
        tag: 'action',
        actions: [
          {
            tag: 'button',
            text: { tag: 'plain_text', content: '✅ 批准' },
            type: 'primary',
            value: { action: 'approve', directionId: dir.id }
          },
          {
            tag: 'button',
            text: { tag: 'plain_text', content: '❌ 拒绝' },
            type: 'danger',
            value: { action: 'reject', directionId: dir.id }
          }
        ]
      });
    }

    if (directions.length > 5) {
      elements.push({
        tag: 'div',
        text: {
          tag: 'lark_md',
          content: `... 还有 ${directions.length - 5} 个方向待审批`
        }
      });
    }

    const card = {
      header: {
        title: { tag: 'plain_text', content: '🔔 进化审批请求' },
        template: 'orange'
      },
      elements
    };

    if (targetUserId && !targetUserId.startsWith('ou_xxx')) {
      console.log(`[FeishuNotifier] Sending approval to ${targetUserId.startsWith('oc_') ? 'group' : 'user'}: ${targetUserId}`);
      return this.sendToUser(targetUserId, card);
    } else {
      console.log('[FeishuNotifier] Sending approval via webhook (no valid ID configured)');
      return this.sendWebhookMessage({
        msg_type: 'interactive',
        card
      });
    }
  }

  async sendExperimentResult(result) {
    const isSuccess = result.success;
    const headerColor = isSuccess ? 'green' : 'red';
    const statusEmoji = isSuccess ? '✅' : '❌';

    return this.sendWebhookMessage({
      msg_type: 'interactive',
      card: {
        header: {
          title: { tag: 'plain_text', content: `${statusEmoji} 实验结果` },
          template: headerColor
        },
        elements: [
          {
            tag: 'div',
            text: {
              tag: 'lark_md',
              content: `**实验名称:** ${result.name || 'AutoResearch'}\n**状态:** ${isSuccess ? '成功' : '失败'}\n**耗时:** ${result.duration || 0}秒`
            }
          },
          {
            tag: 'div',
            text: {
              tag: 'lark_md',
              content: result.success 
                ? `**val_bpb:** ${result.valBpb}\n**改进:** ${result.improvement || 'N/A'}`
                : `**错误:** ${result.error || '未知错误'}`
            }
          }
        ]
      }
    });
  }

  async sendErrorAlert(error, context = {}) {
    return this.sendWebhookMessage({
      msg_type: 'interactive',
      card: {
        header: {
          title: { tag: 'plain_text', content: '⚠️ 系统告警' },
          template: 'red'
        },
        elements: [
          {
            tag: 'div',
            text: {
              tag: 'lark_md',
              content: `**错误信息:**\n${error.message || error}\n\n**时间:** ${new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}\n\n**上下文:**\n${JSON.stringify(context, null, 2)}`
            }
          }
        ]
      }
    });
  }

  async handleCallback(callbackData) {
    const { action, directionId } = callbackData;
    
    console.log(`[FeishuNotifier] Callback received: action=${action}, directionId=${directionId}`);
    
    return {
      success: true,
      action,
      directionId,
      timestamp: Date.now()
    };
  }
}

module.exports = { FeishuNotifier };
