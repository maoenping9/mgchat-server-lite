const http = require('http');
const https = require('https');
const { URL } = require('url');
const crypto = require('crypto');

class OpenChronicleClient {
  constructor(baseUrl = 'http://localhost:8000', apiKey = '') {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.apiKey = apiKey;
    this.headers = {
      'Content-Type': 'application/json',
      ...(apiKey && { 'Authorization': `Bearer ${apiKey}` })
    };
    this._initialized = false;
    this._conversationCache = new Map();
  }

  async init() {
    const available = await this.healthCheck();
    if (!available) {
      throw new Error(`OpenChronicle API not available at ${this.baseUrl}`);
    }
    this._initialized = true;
    console.log('[OpenChronicleClient] Connected to API:', this.baseUrl);
    return this;
  }

  _request(method, path, body = null) {
    return new Promise((resolve, reject) => {
      const url = `${this.baseUrl}${path}`;
      const parsed = new URL(url);
      const options = {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: parsed.pathname + parsed.search,
        method,
        headers: { ...this.headers }
      };

      if (body) {
        const bodyStr = typeof body === 'string' ? body : JSON.stringify(body);
        options.headers['Content-Length'] = Buffer.byteLength(bodyStr);
      }

      const transport = parsed.protocol === 'https:' ? https : http;
      const req = transport.request(options, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            try {
              resolve(JSON.parse(data));
            } catch {
              resolve(data);
            }
          } else if (res.statusCode === 404) {
            resolve(null);
          } else {
            reject(new Error(`OC API error ${res.statusCode}: ${data}`));
          }
        });
      });

      req.on('error', reject);
      if (body) req.write(typeof body === 'string' ? body : JSON.stringify(body));
      req.end();
    });
  }

  async healthCheck() {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);

      const res = await this._request('GET', '/api/v1/health');
      clearTimeout(timeoutId);
      return !!res && res.status !== 'error';
    } catch {
      return false;
    }
  }

  getAgentPath(agentId, clawId) {
    const parts = (clawId || '').split('-');
    return `agent/${parts[0] || 'default'}/${agentId || 'default'}`;
  }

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

  async _ensureConversation(sessionId) {
    if (this._conversationCache.has(sessionId)) {
      return this._conversationCache.get(sessionId);
    }

    let convoList = await this._request('GET', `/api/v1/conversation?limit=10000`);
    if (Array.isArray(convoList)) {
      const existing = convoList.find(c => c.title === sessionId || c.id === sessionId);
      if (existing) {
        this._conversationCache.set(sessionId, existing);
        return existing;
      }
    }

    try {
      const created = await this._request('POST', `/api/v1/conversation`, {
        title: sessionId
      });
      if (created && created.id) {
        this._conversationCache.set(sessionId, created);
        return created;
      }
    } catch (e) {
      console.warn('[OC] _ensureConversation create failed:', e.message);
    }

    const fallback = { id: sessionId, project_id: '', title: sessionId, mode: 'general' };
    this._conversationCache.set(sessionId, fallback);
    return fallback;
  }

  async _ensureProject(projectName) {
    const projects = await this._request('GET', `/api/v1/project`);
    if (Array.isArray(projects)) {
      const existing = projects.find(p => p.name === projectName);
      if (existing) return existing;
    }

    return await this._request('POST', `/api/v1/project`, {
      name: projectName,
      metadata: { created_at: new Date().toISOString() }
    });
  }

  get l0() {
    const self = this;
    return {
      async get(agentPath, sessionId) {
        try {
          const convo = await self._ensureConversation(sessionId);
          const ocId = convo.id || sessionId;

          const result = await self._request('GET', `/api/v1/conversation/${encodeURIComponent(ocId)}/history?limit=100`);
          if (!result || !result.turns) {
            return { messages: [], metadata: {} };
          }

          const messages = (result.turns || []).map(t => ({
            role: 'user',
            content: t.user_text,
            timestamp: t.created_at ? new Date(t.created_at).getTime() : Date.now()
          })).concat((result.turns || []).map(t => ({
            role: 'assistant',
            content: t.assistant_text,
            timestamp: t.created_at ? new Date(t.created_at).getTime() : Date.now()
          })));

          messages.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));

          return { messages, metadata: { abstract: result.conversation?.title || '' } };
        } catch (e) {
          console.warn('[OC-L0] Get failed:', e.message);
          return { messages: [], metadata: {} };
        }
      },

      async save(agentPath, sessionId, data) {
        if (!data.message) return { success: true };

        try {
          const convo = await self._ensureConversation(sessionId);
          const ocId = convo.id || sessionId;

          const role = data.message.role || 'user';
          const content = typeof data.message.content === 'string'
            ? data.message.content
            : JSON.stringify(data.message.content);

          if (role === 'user') {
            self._pendingUserMessage = { sessionId, content, ocId };
          } else if (role === 'assistant' && self._pendingUserMessage?.sessionId === sessionId) {
            const pendingOcId = self._pendingUserMessage.ocId || ocId;
            await self._request('POST', `/api/v1/conversation/${encodeURIComponent(pendingOcId)}/turns`, {
              user_text: self._pendingUserMessage.content,
              assistant_text: content,
              provider: 'mgchat-8015',
              model: ''
            });
            self._pendingUserMessage = null;
          }

          return { success: true };
        } catch (e) {
          console.warn('[OC-L0] Save failed:', e.message);
          return { success: true };
        }
      },

      async addMessage(agentPath, sessionId, message) {
        return self.l0.save(agentPath, sessionId, { message });
      },

      async clear(agentPath, sessionId) {
        try {
          await self._request('POST', `/api/v1/conversation`, { title: sessionId + '_cleared' });
          return { success: true };
        } catch {
          return { success: true };
        }
      },

      async getTotalCount(agentPath) {
        try {
          const convos = await self._request('GET', `/api/v1/conversation`);
          return { count: Array.isArray(convos) ? convos.length : 0, sessions: Array.isArray(convos) ? convos.length : 0 };
        } catch {
          return { count: 0, sessions: 0 };
        }
      }
    };
  }

  get l1() {
    const self = this;
    return {
      async get(agentPath, sessionId) {
        try {
          const convo = await self._ensureConversation(sessionId);
          const ocId = convo.id || sessionId;
          const context = await self._request('GET', `/api/v1/conversation/${encodeURIComponent(ocId)}/context`);
          if (context) {
            return {
              preferences: {},
              context: {},
              summary: context.conversation?.title || convo.title || '',
              topics: []
            };
          }
        } catch (e) {}
        return { preferences: {}, context: {}, summary: '', topics: [] };
      },

      async save() { return { success: true }; },
      async updatePreference() { return { success: true }; },
      async addTopic() { return { success: true }; },

      async setSummary(agentPath, sessionId, summary) {
        try {
          const convo = await self._ensureConversation(sessionId);
          const ocId = convo.id || sessionId;

          const project = await self._ensureProject(agentPath);
          if (project) {
            await self._request('POST', `/api/v1/memory`, {
              content: `[Session Summary] ${summary}`,
              tags: ['summary', 'l1'],
              conversation_id: ocId,
              project_id: project.id
            });
          }
        } catch (e) {
          console.warn('[OC-L1] setSummary failed:', e.message);
        }
        return { success: true };
      }
    };
  }

  get l2() {
    const self = this;
    return {
      async get(agentPath) {
        try {
          const project = await self._ensureProject(agentPath);
          if (project) {
            const memories = await self._request('GET', `/api/v1/memory?limit=50`);
            const filtered = (memories || [])
              .filter(m => m.project_id === project.id)
              .map(m => ({
                id: m.id,
                uri: `oc://memory/${m.id}`,
                content: m.content,
                abstract: m.content?.substring(0, 100) || ''
              }));
            return { knowledge: filtered, history: [], skills: [] };
          }
        } catch (e) {
          console.warn('[OC-L2] get failed:', e.message);
        }
        return { knowledge: [], history: [], skills: [] };
      },

      async save() { return { success: true }; },

      async searchKnowledge(agentPath, query, limit = 5, options = {}) {
        try {
          const results = await self._request('GET',
            `/api/v1/memory/search?query=${encodeURIComponent(query)}&top_k=${limit}`
          );
          if (results && results.length > 0) {
            return results.map(m => ({
              id: m.id,
              uri: `oc://memory/${m.id}`,
              abstract: m.content?.substring(0, 200) || '',
              score: 0.9,
              content: m.content,
              category: 'knowledge'
            }));
          }
        } catch (e) {
          console.warn('[OC-L2] server search failed:', e.message);
        }

        return await self._clientSideSearch(agentPath, query, limit);
      },

      async addKnowledge(agentPath, content, metadata = {}) {
        try {
          const project = await self._ensureProject(agentPath);
          if (project) {
            const saved = await self._request('POST', `/api/v1/memory`, {
              content: typeof content === 'string' ? content : JSON.stringify(content),
              tags: metadata.tags || ['knowledge', 'l2'],
              pinned: metadata.pinned || false,
              project_id: project.id
            });
            return { id: saved?.id || `k${Date.now()}`, content, metadata, uri: `oc://memory/${saved?.id}` };
          }
        } catch (e) {
          console.warn('[OC-L2] addKnowledge failed:', e.message);
        }
        return { id: `k${Date.now()}`, content, metadata };
      },

      async archiveConversation() { return { success: true }; }
    };
  }

  get l3() {
    return {
      async storeGene(gene) { return gene; },
      async getGene() { return null; },
      async queryGenes() { return []; },
      async logEvolutionEvent(event) { return event; },
      async getEvolutionEvents() { return []; },
      async getStats() {
        return { total_genes: 0, solidified_genes: 0, pending_genes: 0, average_gdi: 0, total_events: 0, gene_types: [] };
      }
    };
  }

  async createSession(clawId, agentId) {
    const sessionId = `default-${clawId}-${agentId}`;
    return this._ensureConversation(sessionId);
  }

  async getSession(sessionId) {
    return this._ensureConversation(sessionId);
  }

  async deleteSession(sessionId) {
    try {
      await this._request('POST', `/api/v1/conversation`, { title: `${sessionId}_deleted` });
      this._conversationCache.delete(sessionId);
      return { success: true };
    } catch {
      return { success: true };
    }
  }

  async addMessage(sessionId, role, content) {
    return this.l0.save(null, sessionId, { message: { role, content } });
  }

  async commitSession(sessionId) {
    return { success: true };
  }

  async extractMemories(sessionId) {
    try {
      const memories = await this._request('GET', `/api/v1/memory?limit=20`);
      return (memories || []).filter(m => m.conversation_id === sessionId);
    } catch {
      return [];
    }
  }

  async getSessions(agentPath) {
    try {
      const convos = await this._request('GET', `/api/v1/conversation?limit=10000`);
      if (!Array.isArray(convos)) return [];

      const sessions = [];
      for (const c of convos) {
        const sid = c.id || '';
        if (!sid.startsWith('default-')) continue;

        const parts = sid.replace('default-', '').split('-');
        const agentId = parts.pop() || 'main';
        const clawId = parts.join('-');

        let lastMsg = '';
        let messageCount = 0;
        let lastTime = null;

        try {
          const history = await this._request('GET', `/api/v1/conversation/${encodeURIComponent(sid)}/history?limit=1`);
          if (history?.turns?.length > 0) {
            const lastTurn = history.turns[history.turns.length - 1];
            lastMsg = (lastTurn.assistant_text || '').substring(0, 50);
            lastTime = lastTurn.created_at ? new Date(lastTurn.created_at).getTime() : null;
            messageCount = history.turns.length;
          }
        } catch {}

        sessions.push({
          id: sid,
          name: sid,
          clawId,
          agentId,
          lastModified: lastTime,
          messageCount,
          lastMessage: lastMsg
        });
      }
      return sessions;
    } catch (e) {
      console.error('[OC] getSessions error:', e.message);
      return [];
    }
  }

  async getContextPreview(agentPath, clawId, agentId) {
    try {
      const sessionId = `default-${clawId}-${agentId}`;
      const l0 = await this.l0.get(agentPath, sessionId);
      const preview = (l0.messages || []).slice(-5).map(m => ({
        role: m.role,
        content: (m.content || '').substring(0, 100) + ((m.content || '').length > 100 ? '...' : '')
      }));
      return {
        config: { includeL0: true, includeL1: true, includeL2: true },
        preview,
        totalMessages: l0.messages?.length || 0
      };
    } catch {
      return { config: { includeL0: true, includeL1: true, includeL2: true }, preview: [], totalMessages: 0 };
    }
  }

  async getAgentContext(agentId, clawId, sessionId = null) {
    const sid = sessionId || `default-${clawId}-${agentId}`;
    const userUri = this.getAgentPath(agentId, clawId);

    let l0 = { messages: [], metadata: {} };
    let l1 = { preferences: {}, context: {}, summary: '', topics: [] };
    let l2 = { knowledge: [], history: [], skills: [], memories: [] };

    try {
      l0 = await this.l0.get(userUri, sid);
    } catch {}

    try {
      l1 = await this.l1.get(userUri, sid);
    } catch {}

    try {
      l2Data = await this.l2.get(userUri);
      l2.knowledge = l2Data.knowledge || [];
    } catch {}

    try {
      const userMemories = await this.find('', { targetUri: '', limit: 20 });
      l2.memories.push(...userMemories.slice(0, 10).map(m => ({
        id: m.id,
        uri: m.uri,
        category: 'user',
        abstract: m.abstract || '',
        active_count: 0
      })));
    } catch {}

    try {
      const agentMemories = await this.find('', { targetUri: userUri, limit: 10 });
      l2.memories.push(...agentMemories.map(m => ({
        id: m.id,
        uri: m.uri,
        category: 'agent',
        abstract: m.abstract || '',
        active_count: 0
      })));
    } catch {}

    return { l0, l1, l2 };
  }

  async readContent(uri) {
    if (uri.startsWith('viking://session/')) {
      const sessionId = uri.replace('viking://session/', '').replace('/messages.jsonl', '');
      try {
        const convo = await this._ensureConversation(sessionId);
        const ocId = convo.id || sessionId;
        const result = await this._request('GET', `/api/v1/conversation/${encodeURIComponent(ocId)}/history?limit=100`);
        if (result?.turns) {
          return result.turns.map(t =>
            JSON.stringify({ role: 'user', content: t.user_text, created_at: t.created_at }) + '\n' +
            JSON.stringify({ role: 'assistant', content: t.assistant_text, created_at: t.created_at })
          ).join('\n');
        }
      } catch {}
      return '';
    }
    return '';
  }

  async getAbstract(uri) {
    if (uri.includes('memory/') || uri.includes('memories/')) {
      const memoryId = uri.split('/').pop();
      try {
        const mem = await this._request('GET', `/api/v1/memory/${memoryId}`);
        return mem?.content?.substring(0, 500) || '';
      } catch {}
    }
    return '';
  }

  async getOverview(uri) {
    if (uri.startsWith('viking://session/')) {
      const sessionId = uri.replace('viking://session/', '');
      try {
        const convo = await this._ensureConversation(sessionId);
        const ocId = convo.id || sessionId;
        const context = await this._request('GET', `/api/v1/conversation/${encodeURIComponent(ocId)}/context`);
        if (context) {
          const turns = context.recent_turns || [];
          return turns.map(t => `${t.user_text?.substring(0, 100)} → ${t.assistant_text?.substring(0, 100)}`).join('\n');
        }
      } catch {}
    }
    return '';
  }

  async find(query, options = {}) {
    try {
      const params = new URLSearchParams({
        query: query || '',
        top_k: String(options.limit || 10)
      });
      if (options.offset) params.append('offset', String(options.offset));

      const results = await this._request('GET', `/api/v1/memory/search?${params}`);
      if (results && results.length > 0) {
        return results.map(m => ({
          uri: `oc://memory/${m.id}`,
          abstract: m.content?.substring(0, 200) || '',
          score: 0.9,
          content: m.content,
          id: m.id,
          active_count: m.pinned ? 10 : 1
        }));
      }
    } catch (e) {
      console.warn('[OC] find error:', e.message);
    }

    return await this._clientSideSearch(null, query, options.limit || 10);
  }

  async _clientSideSearch(agentPath, query, limit = 5) {
    try {
      const allMemories = await this._request('GET', `/api/v1/memory?limit=200`);
      if (!Array.isArray(allMemories) || allMemories.length === 0) return [];

      const q = (query || '').toLowerCase();
      const scored = allMemories
        .map(m => {
          const content = (m.content || '').toLowerCase();
          let score = 0;
          if (content.includes(q)) score = 0.7 + (q.length / content.length) * 0.2;
          const tags = (m.tags || []).join(' ').toLowerCase();
          if (tags.includes(q)) score += 0.1;
          return { ...m, _score: score };
        })
        .filter(m => m._score > 0)
        .sort((a, b) => b._score - a._score)
        .slice(0, limit);

      return scored.map(m => ({
        uri: `oc://memory/${m.id}`,
        abstract: m.content?.substring(0, 200) || '',
        score: m._score,
        content: m.content,
        id: m.id,
        active_count: m.pinned ? 10 : 1
      }));
    } catch (e) {
      console.warn('[OC] clientSideSearch error:', e.message);
      return [];
    }
  }

  async search(query, sessionId, options = {}) {
    return this.find(query, options);
  }

  async ls(uri, options = {}) {
    try {
      if (uri.startsWith('viking://resources/projects/')) {
        const projects = await this._request('GET', `/api/v1/project`);
        return (projects || []).map(p => ({
          name: p.name,
          uri: `oc://project/${p.id}`,
          isDir: true,
          abstract: p.title || p.name
        }));
      }

      if (uri.includes('/decisions/') || uri.includes('/architecture/') ||
          uri.includes('/progress/') || uri.includes('/context/')) {
        return [];
      }

      const memories = await this._request('GET', `/api/v1/memory?limit=100`);
      return (memories || []).map(m => ({
        name: m.id,
        uri: `oc://memory/${m.id}`,
        isDir: false,
        abstract: m.content?.substring(0, 100) || ''
      }));
    } catch (e) {
      console.warn('[OC] ls error:', e.message);
      return [];
    }
  }

  async tree(uri, options = {}) {
    return this.ls(uri, options);
  }

  async stat(uri) {
    return { exists: true, type: 'file', size: 0 };
  }

  async mkdir(uri) {
    const projectName = uri.split('/').pop();
    try {
      await this._ensureProject(projectName);
    } catch {}
    return { success: true };
  }

  async rm(uri, recursive = false) {
    if (uri.includes('memory/')) {
      const memoryId = uri.split('/').pop();
      try {
        await this._request('DELETE', `/api/v1/memory/${memoryId}`);
      } catch {}
    }
    return { success: true };
  }

  async mv(fromUri, toUri) {
    return { success: true };
  }

  async write_file(uri, content) {
    try {
      const projectName = uri.split('/')[3] || 'default';
      const filename = uri.split('/').pop() || 'note.md';
      const project = await this._ensureProject(projectName);
      if (project) {
        await this._request('POST', `/api/v1/memory`, {
          content: typeof content === 'string' ? content : JSON.stringify(content),
          tags: ['file', filename],
          project_id: project.id
        });
      }
    } catch (e) {
      console.warn('[OC] write_file error:', e.message);
    }
    return { success: true };
  }

  async read_file(uri) {
    return this.readContent(uri);
  }

  async createProject(projectName, description = '', metadata = {}) {
    try {
      const project = await this._request('POST', `/api/v1/project`, {
        name: projectName,
        metadata: { description, created_at: new Date().toISOString(), ...metadata }
      });
      console.log(`[OpenChronicleClient] Created project: ${projectName} at oc://project/${project?.id}`);
      return `oc://project/${project?.id || projectName}`;
    } catch (error) {
      console.error(`[OpenChronicleClient] Failed to create project ${projectName}:`, error.message);
      throw error;
    }
  }

  async _getSessionMessages(sessionId) {
    try {
      const convo = await this._ensureConversation(sessionId);
      const ocId = convo.id || sessionId;
      const result = await this._request('GET', `/api/v1/conversation/${encodeURIComponent(ocId)}/history?limit=100`);
      if (!result?.turns) return [];

      const messages = [];
      for (const t of result.turns) {
        if (t.user_text) {
          messages.push({
            role: 'user',
            content: t.user_text,
            timestamp: t.created_at ? new Date(t.created_at).getTime() : Date.now()
          });
        }
        if (t.assistant_text) {
          messages.push({
            role: 'assistant',
            content: t.assistant_text,
            timestamp: t.created_at ? new Date(t.created_at).getTime() : Date.now()
          });
        }
      }
      messages.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
      return messages;
    } catch (e) {
      console.error('[OC] _getSessionMessages error:', e);
      return [];
    }
  }

  _handleResponse(res) {
    return res;
  }

  async getGroupContext(groupId) {
    return { shared: { preferences: {}, context: {} }, history: { knowledge: [], history: [] } };
  }

  async saveGroupContext(groupId, context) {
    return { success: true };
  }

  async saveAgentContext(agentId, clawId, sessionId, context) {
    return { success: true };
  }

  async storeGene(gene) { return this.l3.storeGene(gene); }
  async getGene(geneId) { return this.l3.getGene(geneId); }
  async queryGenes(criteria) { return this.l3.queryGenes(criteria); }
  async logEvolutionEvent(event) { return this.l3.logEvolutionEvent(event); }
  async getEvolutionEvents(criteria) { return this.l3.getEvolutionEvents(criteria); }

  async getContext(agentPath, options = {}) {
    const sessionId = options.sessionId || `default-${agentPath.replace(/\//g, '-')}`;
    const level = options.level || 'summary';
    const ctx = await this.getAgentContext(
      agentPath.split('/').pop() || 'main',
      agentPath.split('/')[1] || 'local',
      sessionId
    );
    if (level === 'full') {
      return ctx;
    }
    return {
      l0: { messages: (ctx.l0.messages || []).slice(-5), metadata: ctx.l0.metadata },
      l1: { summary: ctx.l1.summary || '', preferences: {} },
      l2: ctx.l2
    };
  }

  async getFullContext(agentPath) {
    return this.getAgentContext(
      agentPath.split('/').pop() || 'main',
      agentPath.split('/')[1] || 'local'
    );
  }

  async getFullSession(sessionId) {
    try {
      const convo = await this._ensureConversation(sessionId);
      const ocId = convo.id || sessionId;
      const [history, context] = await Promise.all([
        this._request('GET', `/api/v1/conversation/${encodeURIComponent(ocId)}/history?limit=100`),
        this._request('GET', `/api/v1/conversation/${encodeURIComponent(ocId)}/context`)
      ]);
      return {
        session: { id: ocId, title: convo.title || sessionId },
        history: history?.turns || [],
        context: context
      };
    } catch (e) {
      return { session: { id: sessionId }, history: [], context: null };
    }
  }
}

module.exports = { OpenChronicleClient };
