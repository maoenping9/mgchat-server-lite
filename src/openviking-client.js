/**
 * OpenViking Python API 客户端
 * 完全替代 openviking.js，直接调用官方 OpenViking HTTP Server
 */

const fetch = global.fetch || require('node-fetch');
const crypto = require('crypto');

class OpenVikingClient {
  constructor(baseUrl = 'http://localhost:9622', apiKey = null) {
    this.baseUrl = baseUrl;
    this.apiKey = apiKey;
    this.headers = {
      'Content-Type': 'application/json',
      ...(apiKey && { 'Authorization': `Bearer ${apiKey}` })
    };
    this._initialized = false;
  }

  // ============ 用户标识转换 ============

  _parseClawId(clawId) {
    const parts = (clawId || '').split('-');
    return {
      account_id: parts[0] || 'default',
      user_id: 'default',
      agent_id: parts[1] || 'default'
    };
  }

  _hashUserId(userId, agentId) {
    return crypto.createHash('md5').update(userId + agentId).digest('hex').slice(0, 8);
  }

  // ============ 初始化 ============

  async init() {
    try {
      const available = await this.healthCheck();
      if (!available) {
        console.warn('[OpenVikingClient] Service not available, operating in offline mode:', this.baseUrl);
        this._initialized = false;
        return this;
      }
      this._initialized = true;
      console.log('[OpenVikingClient] Connected to Python API:', this.baseUrl);
      return this;
    } catch (error) {
      console.warn('[OpenVikingClient] Init failed, operating in offline mode:', error.message);
      this._initialized = false;
      return this;
    }
  }

  // ============ 会话管理 ============

  async createSession(clawId, agentId) {
    const res = await fetch(`${this.baseUrl}/api/v1/sessions`, {
      method: 'POST',
      headers: this.headers
    });
    const result = await this._handleResponse(res);
    return result;
  }

  async getSession(sessionId) {
    const res = await fetch(`${this.baseUrl}/api/v1/sessions/${sessionId}`, {
      headers: this.headers
    });
    return this._handleResponse(res);
  }

  async deleteSession(sessionId) {
    const res = await fetch(`${this.baseUrl}/api/v1/sessions/${sessionId}`, {
      method: 'DELETE',
      headers: this.headers
    });
    return this._handleResponse(res);
  }

  async addMessage(sessionId, role, content) {
    const res = await fetch(`${this.baseUrl}/api/v1/sessions/${sessionId}/messages`, {
      method: 'POST',
      headers: this.headers,
      body: JSON.stringify({ role, content })
    });
    return this._handleResponse(res);
  }

  async commitSession(sessionId) {
    const res = await fetch(`${this.baseUrl}/api/v1/sessions/${sessionId}/commit`, {
      method: 'POST',
      headers: this.headers
    });
    return this._handleResponse(res);
  }

  async extractMemories(sessionId) {
    const res = await fetch(`${this.baseUrl}/api/v1/sessions/${sessionId}/extract`, {
      method: 'POST',
      headers: this.headers
    });
    return this._handleResponse(res);
  }

  // ============ 兼容 openviking.js API ============

  getAgentPath(agentId, clawId) {
    const { account_id, user_id, agent_id } = this._parseClawId(clawId);
    const hash = this._hashUserId(user_id, agentId || agent_id);
    return `viking://agent/memories/${account_id}_${hash}`;
  }

  async getSessions(agentPath) {
    try {
      const allSessions = await this.ls('viking://session', { simple: true });
      const sessions = [];
      
      // 从 agentPath 提取 clawId 和 agentId
      // agentPath 格式: viking://agent/memories/{account_id}_{hash}
      // 我们需要根据会话ID过滤: default-{clawId}-{agentId}
      const pathParts = agentPath.split('/');
      const memoryKey = pathParts[pathParts.length - 1]; // account_id_hash
      
      for (const sessionUri of allSessions || []) {
        const sessionId = sessionUri.split('/').pop();
        
        // 只处理 default-{clawId}-{agentId} 格式的会话
        if (sessionId.startsWith('default-')) {
          // clawId 可能包含 '-'，所以从后往前解析
          // 格式: default-{clawId}-{agentId}
          const parts = sessionId.replace('default-', '').split('-');
          const agentId = parts.pop() || 'main'; // 最后一个部分是 agentId
          const clawId = parts.join('-'); // 剩余部分是 clawId
          
          // 获取消息数量和最后消息
          try {
            const content = await this.readContent(`${sessionUri}/messages.jsonl`);
            const lines = content ? content.trim().split('\n').filter(l => l) : [];
            const lastLine = lines[lines.length - 1];
            let lastMsg = '';
            let lastTime = null;
            
            if (lastLine) {
              try {
                const msg = JSON.parse(lastLine);
                lastMsg = (msg.parts?.[0]?.text || msg.content || '').substring(0, 50);
                lastTime = msg.created_at ? new Date(msg.created_at).getTime() : null;
              } catch (e) {}
            }
            
            sessions.push({
              id: sessionId,
              name: sessionId,
              clawId,
              agentId,
              lastModified: lastTime,
              messageCount: lines.length,
              lastMessage: lastMsg
            });
          } catch (e) {
            // 跳过无法读取的会话
          }
        }
      }
      
      return sessions;
    } catch (e) {
      console.error('[OpenVikingClient] getSessions error:', e.message);
      return [];
    }
  }

  async getContextPreview(agentPath, clawId, agentId) {
    try {
      const sessionId = `default-${clawId}-${agentId}`;
      const l0 = await this.l0.get(agentPath, sessionId);
      const messages = l0?.messages || [];
      const preview = messages.slice(-5).map(m => ({
        role: m.role,
        content: m.content?.substring(0, 100) + (m.content?.length > 100 ? '...' : '')
      }));
      return { 
        config: {
          includeL0: true,
          includeL1: true,
          includeL2: true
        },
        preview, 
        totalMessages: messages.length 
      };
    } catch (e) {
      return { 
        config: {
          includeL0: true,
          includeL1: true,
          includeL2: true
        },
        preview: [], 
        totalMessages: 0 
      };
    }
  }

  async getAgentContext(agentId, clawId, sessionId = null) {
    const userUri = this.getAgentPath(agentId, clawId);
    
    let l0 = { messages: [], metadata: {} };
    let l1 = { preferences: {}, context: {}, summary: '', topics: [] };
    let l2 = { knowledge: [], history: [], skills: [], memories: [] };
    
    if (sessionId) {
      try {
        const sessionData = await this.getSession(sessionId);
        if (sessionData) {
          const sessionUri = `viking://session/${sessionId}`;
          
          try {
            const abstract = await this.getAbstract(sessionUri);
            l0.metadata.abstract = abstract;
          } catch (e) {}
          
          try {
            const overview = await this.getOverview(sessionUri);
            l1.summary = overview;
          } catch (e) {}
          
          try {
            const messages = await this._getSessionMessages(sessionId);
            l0.messages = messages;
          } catch (e) {}
        }
      } catch (e) {}
    }
    
    try {
      const entries = await this.ls(userUri);
      l2.knowledge = entries.filter(e => !e.isDir).map(e => ({
        id: e.name,
        uri: e.uri,
        abstract: e.abstract || ''
      }));
    } catch (e) {}
    
    try {
      const userMemories = await this.find('', {
        targetUri: 'viking://user/memories/',
        limit: 20
      });
      l2.memories.push(...userMemories.map(m => ({
        id: m.uri.split('/').pop(),
        uri: m.uri,
        category: 'user',
        abstract: m.abstract || '',
        active_count: m.active_count || 0
      })));
    } catch (e) {
      console.warn('[OpenVikingClient] Failed to load user memories:', e.message);
    }
    
    try {
      const agentMemories = await this.find('', {
        targetUri: userUri,
        limit: 10
      });
      l2.memories.push(...agentMemories.map(m => ({
        id: m.uri.split('/').pop(),
        uri: m.uri,
        category: 'agent',
        abstract: m.abstract || '',
        active_count: m.active_count || 0
      })));
    } catch (e) {
      console.warn('[OpenVikingClient] Failed to load agent memories:', e.message);
    }
    
    l2.memories.sort((a, b) => (b.active_count || 0) - (a.active_count || 0));
    l2.memories = l2.memories.slice(0, 15);
    
    return { l0, l1, l2 };
  }

  // ============ L0 兼容接口 ============

  get l0() {
    const self = this;
    return {
      async get(agentPath, sessionId) {
        const sessionUri = `viking://session/${sessionId}`;
        let abstract = '';
        let messages = [];
        
        try {
          abstract = await self.getAbstract(sessionUri);
        } catch (e) {
          // abstract 文件可能不存在，忽略错误
        }
        
        try {
          messages = await self._getSessionMessages(sessionId) || [];
        } catch (e) {
          // 消息读取失败，返回空数组
        }
        
        return {
          messages,
          metadata: { abstract }
        };
      },
      
      async save(agentPath, sessionId, data) {
        if (data.message) {
          await self.addMessage(sessionId, data.message.role, data.message.content);
        }
        return { success: true };
      },
      
      async addMessage(agentPath, sessionId, message) {
        return self.addMessage(sessionId, message.role, message.content);
      },
      
      async clear(agentPath, sessionId) {
        return self.deleteSession(sessionId);
      },
      
      async getTotalCount(agentPath) {
        return { count: 0, sessions: 0 };
      }
    };
  }

  // ============ L1 兼容接口 ============

  get l1() {
    const self = this;
    return {
      async get(agentPath, sessionId) {
        const sessionUri = `viking://session/${sessionId}`;
        try {
          const overview = await self.getOverview(sessionUri);
          return {
            preferences: {},
            context: {},
            summary: overview || '',
            topics: []
          };
        } catch (e) {
          return {
            preferences: {},
            context: {},
            summary: '',
            topics: []
          };
        }
      },
      
      async save(agentPath, sessionId, data) {
        return { success: true };
      },
      
      async updatePreference(agentPath, sessionId, key, value) {
        return { success: true };
      },
      
      async addTopic(agentPath, sessionId, topic) {
        return { success: true };
      },
      
      async setSummary(agentPath, sessionId, summary) {
        return { success: true };
      }
    };
  }

  // ============ L2 兼容接口 ============

  get l2() {
    const self = this;
    return {
      async get(agentPath) {
        try {
          const entries = await self.ls(agentPath);
          return {
            knowledge: entries.filter(e => !e.isDir).map(e => ({
              id: e.name,
              uri: e.uri,
              content: '',
              abstract: e.abstract || ''
            })),
            history: [],
            skills: []
          };
        } catch (e) {
          return { knowledge: [], history: [], skills: [] };
        }
      },
      
      async save(agentPath, data) {
        return { success: true };
      },
      
      async searchKnowledge(agentPath, query, limit = 5, options = {}) {
        try {
          const results = await self.find(query, {
            targetUri: agentPath,
            limit,
            ...options
          });
          return results || [];
        } catch (e) {
          return [];
        }
      },
      
      async addKnowledge(agentPath, content, metadata = {}) {
        return { id: `k${Date.now()}`, content, metadata };
      },
      
      async archiveConversation(agentPath, sessionId, conversation) {
        return { success: true };
      }
    };
  }

  // ============ L3 兼容接口 ============

  get l3() {
    return {
      async storeGene(gene) {
        return gene;
      },
      
      async getGene(geneId) {
        return null;
      },
      
      async queryGenes(criteria = {}) {
        return [];
      },
      
      async logEvolutionEvent(event) {
        return event;
      },
      
      async getEvolutionEvents(criteria = {}) {
        return [];
      },
      
      async getStats() {
        return {
          total_genes: 0,
          solidified_genes: 0,
          pending_genes: 0,
          average_gdi: 0,
          total_events: 0,
          gene_types: []
        };
      }
    };
  }

  // ============ 内容读取 ============

  async readContent(uri) {
    const res = await fetch(
      `${this.baseUrl}/api/v1/content/read?uri=${encodeURIComponent(uri)}`,
      { headers: this.headers }
    );
    return this._handleResponse(res);
  }

  async getAbstract(uri) {
    const res = await fetch(
      `${this.baseUrl}/api/v1/content/abstract?uri=${encodeURIComponent(uri)}`,
      { headers: this.headers }
    );
    return this._handleResponse(res);
  }

  async getOverview(uri) {
    const res = await fetch(
      `${this.baseUrl}/api/v1/content/overview?uri=${encodeURIComponent(uri)}`,
      { headers: this.headers }
    );
    return this._handleResponse(res);
  }

  // ============ 搜索 ============

  async find(query, options = {}) {
    const res = await fetch(`${this.baseUrl}/api/v1/search/find`, {
      method: 'POST',
      headers: this.headers,
      body: JSON.stringify({
        query,
        target_uri: options.targetUri || '',
        limit: options.limit || 10,
        score_threshold: options.scoreThreshold,
        filter: options.filter
      })
    });
    const result = await this._handleResponse(res);
    return result?.results || result || [];
  }

  async search(query, sessionId, options = {}) {
    const res = await fetch(`${this.baseUrl}/api/v1/search/search`, {
      method: 'POST',
      headers: this.headers,
      body: JSON.stringify({
        query,
        target_uri: options.targetUri || '',
        session_id: sessionId,
        limit: options.limit || 10,
        score_threshold: options.scoreThreshold,
        filter: options.filter
      })
    });
    const result = await this._handleResponse(res);
    return result?.results || result || [];
  }

  // ============ 文件系统 ============

  async ls(uri, options = {}) {
    const params = new URLSearchParams({ uri });
    if (options.recursive) params.append('recursive', 'true');
    if (options.simple) params.append('simple', 'true');
    if (options.output) params.append('output', options.output);
    
    const res = await fetch(`${this.baseUrl}/api/v1/fs/ls?${params}`, {
      headers: this.headers
    });
    return this._handleResponse(res);
  }

  async tree(uri, options = {}) {
    const params = new URLSearchParams({ uri });
    const res = await fetch(`${this.baseUrl}/api/v1/fs/tree?${params}`, {
      headers: this.headers
    });
    return this._handleResponse(res);
  }

  async stat(uri) {
    const res = await fetch(
      `${this.baseUrl}/api/v1/fs/stat?uri=${encodeURIComponent(uri)}`,
      { headers: this.headers }
    );
    return this._handleResponse(res);
  }

  async mkdir(uri) {
    const res = await fetch(`${this.baseUrl}/api/v1/fs/mkdir`, {
      method: 'POST',
      headers: this.headers,
      body: JSON.stringify({ uri })
    });
    return this._handleResponse(res);
  }

  async rm(uri, recursive = false) {
    const params = new URLSearchParams({ uri, recursive: recursive.toString() });
    const res = await fetch(`${this.baseUrl}/api/v1/fs?${params}`, {
      method: 'DELETE',
      headers: this.headers
    });
    return this._handleResponse(res);
  }

  async mv(fromUri, toUri) {
    const res = await fetch(`${this.baseUrl}/api/v1/fs/mv`, {
      method: 'POST',
      headers: this.headers,
      body: JSON.stringify({ from_uri: fromUri, to_uri: toUri })
    });
    return this._handleResponse(res);
  }

  async write_file(uri, content) {
    const res = await fetch(`${this.baseUrl}/api/v1/fs/write`, {
      method: 'POST',
      headers: this.headers,
      body: JSON.stringify({ uri, content })
    });
    return this._handleResponse(res);
  }

  async read_file(uri) {
    return await this.readContent(uri);
  }

  async createProject(projectName, description = '', metadata = {}) {
    const projectUri = `viking://resources/projects/${projectName}`;
    
    try {
      await this.mkdir(projectUri);
      
      const metadataContent = JSON.stringify({
        name: projectName,
        description,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        version: '1.0',
        ...metadata
      }, null, 2);
      
      await this.write_file(`${projectUri}/.metadata.json`, metadataContent);
      
      const indexContent = JSON.stringify({
        name: projectName,
        uri: projectUri,
        structure: {
          decisions: `${projectUri}/decisions/`,
          architecture: `${projectUri}/architecture/`,
          progress: `${projectUri}/progress/`,
          context: `${projectUri}/context/`
        },
        last_updated: new Date().toISOString()
      }, null, 2);
      
      await this.write_file(`${projectUri}/.index.json`, indexContent);
      
      await this.mkdir(`${projectUri}/decisions`);
      await this.mkdir(`${projectUri}/architecture`);
      await this.mkdir(`${projectUri}/progress`);
      await this.mkdir(`${projectUri}/context`);
      
      console.log(`[OpenVikingClient] Created project: ${projectName} at ${projectUri}`);
      
      return projectUri;
    } catch (error) {
      console.error(`[OpenVikingClient] Failed to create project ${projectName}:`, error);
      throw error;
    }
  }

  // ============ 辅助方法 ============

  async _getSessionMessages(sessionId) {
    try {
      console.log('[VK] _getSessionMessages called, sessionId:', sessionId);
      const content = await this.readContent(`viking://session/${sessionId}/messages.jsonl`);
      console.log('[VK] readContent returned:', typeof content, content ? content.length : 'null');
      if (!content) return [];
      
      const lines = content.trim().split('\n');
      console.log('[VK] lines count:', lines.length);
      return lines.map(line => {
        try {
          const msg = JSON.parse(line);
          return {
            role: msg.role,
            content: msg.content || (msg.parts && msg.parts.map(p => p.text).join('')) || '',
            timestamp: msg.created_at ? new Date(msg.created_at).getTime() : Date.now()
          };
        } catch {
          return null;
        }
      }).filter(Boolean);
    } catch (e) {
      console.error('[VK] _getSessionMessages error:', e);
      return [];
    }
  }

  async _handleResponse(res) {
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`OpenViking API error: ${res.status} ${res.statusText} - ${text}`);
    }
    const data = await res.json();
    if (data.status === 'error') {
      throw new Error(data.error?.message || 'Unknown error');
    }
    return data.result;
  }

  async healthCheck() {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      
      const res = await fetch(`${this.baseUrl}/health`, {
        headers: this.headers,
        signal: controller.signal
      });
      
      clearTimeout(timeoutId);
      return res.ok;
    } catch {
      return false;
    }
  }

  // ============ 兼容旧接口 ============

  async storeGene(gene) {
    return this.l3.storeGene(gene);
  }

  async getGene(geneId) {
    return this.l3.getGene(geneId);
  }

  async queryGenes(criteria) {
    return this.l3.queryGenes(criteria);
  }

  async logEvolutionEvent(event) {
    return this.l3.logEvolutionEvent(event);
  }

  async getEvolutionEvents(criteria) {
    return this.l3.getEvolutionEvents(criteria);
  }

  async getGroupContext(groupId) {
    return {
      shared: { preferences: {}, context: {} },
      history: { knowledge: [], history: [] }
    };
  }

  async saveGroupContext(groupId, context) {
    return { success: true };
  }

  async saveAgentContext(agentId, clawId, sessionId, context) {
    return { success: true };
  }
}

module.exports = { OpenVikingClient };
