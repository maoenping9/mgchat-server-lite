const fs = require('fs');
const path = require('path');
const { SQLiteStore } = require('./sqlite-store');

class GroupManager {
  constructor(dataPath, useSQLite = true) {
    this.dataPath = dataPath || '/mnt/mep/mgchat/storage-lite';
    this.useSQLite = useSQLite;
    this.groups = new Map();
    this.groupHistories = new Map();
    this.discussionStates = new Map();
    this.privateHistories = new Map();
    this.sessionStore = new Map();
    this.topicHistories = new Map();
    fs.mkdirSync(this.dataPath, { recursive: true });
    
    if (useSQLite) {
      const dbPath = path.join(this.dataPath, 'mgchat-lite.db');
      this.store = new SQLiteStore(dbPath);
    }
    
    this.loadExistingGroups();
  }

  generateSessionKey(groupId, topicId) {
    if (topicId && topicId !== 'main') {
      return `group:${groupId}:topic:${topicId}`;
    }
    return `group:${groupId}:main`;
  }

  parseSessionKey(sessionKey) {
    const match = sessionKey.match(/^group:([^:]+):(?:(topic):([^:]+)|main)$/);
    if (!match) return null;
    if (match[2] === 'topic') {
      return { groupId: match[1], topicId: match[3] };
    }
    return { groupId: match[1], topicId: 'main' };
  }

  createTopic(groupId, topicData) {
    const group = this.groups.get(groupId);
    if (!group) return null;

    const topicId = topicData.id || `topic-${Date.now()}`;
    const sessionKey = this.generateSessionKey(groupId, topicId);
    
    const topic = {
      id: topicId,
      name: topicData.name || '未命名话题',
      description: topicData.description || '',
      createdAt: new Date().toISOString(),
      createdBy: topicData.createdBy || 'system',
      metadata: topicData.metadata || {}
    };

    if (!group.topics) group.topics = {};
    group.topics[topicId] = topic;
    
    this.sessionStore.set(sessionKey, {
      topicId,
      groupId,
      messageCount: 0,
      lastActivity: new Date().toISOString(),
      createdAt: topic.createdAt
    });

    this.topicHistories.set(sessionKey, {
      messages: [],
      metadata: {
        topicId,
        groupId,
        name: topic.name,
        createdAt: topic.createdAt
      }
    });

    this.saveGroup(groupId);
    console.log(`[GroupManager] 创建话题: ${topicId} 在群聊 ${groupId}`);
    return topic;
  }

  getTopic(groupId, topicId) {
    const group = this.groups.get(groupId);
    if (!group || !group.topics) return null;
    return group.topics[topicId] || null;
  }

  getTopics(groupId) {
    const group = this.groups.get(groupId);
    if (!group || !group.topics) return [];
    return Object.values(group.topics);
  }

  deleteTopic(groupId, topicId) {
    const group = this.groups.get(groupId);
    if (!group || !group.topics || !group.topics[topicId]) return false;

    delete group.topics[topicId];
    
    const sessionKey = this.generateSessionKey(groupId, topicId);
    this.sessionStore.delete(sessionKey);
    this.topicHistories.delete(sessionKey);

    const topicFile = this.getTopicFile(groupId, topicId);
    if (fs.existsSync(topicFile)) {
      fs.unlinkSync(topicFile);
    }

    this.saveGroup(groupId);
    console.log(`[GroupManager] 删除话题: ${topicId} 在群聊 ${groupId}`);
    return true;
  }

  getTopicFile(groupId, topicId) {
    const safeGroupId = this.sanitizeFilename(groupId);
    const safeTopicId = this.sanitizeFilename(topicId);
    const dir = path.join(this.getGroupDir(), safeGroupId, 'topics');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, `${safeTopicId}.json`);
  }

  saveTopicHistory(groupId, topicId) {
    const sessionKey = this.generateSessionKey(groupId, topicId);
    const history = this.topicHistories.get(sessionKey);
    if (!history) return;

    const file = this.getTopicFile(groupId, topicId);
    fs.writeFileSync(file, JSON.stringify(history, null, 2));
  }

  loadTopicHistory(groupId, topicId) {
    const sessionKey = this.generateSessionKey(groupId, topicId);
    
    if (this.topicHistories.has(sessionKey)) {
      return this.topicHistories.get(sessionKey);
    }

    const file = this.getTopicFile(groupId, topicId);
    if (fs.existsSync(file)) {
      try {
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        this.topicHistories.set(sessionKey, data);
        return data;
      } catch (e) {
        console.error(`[GroupManager] 加载话题历史失败: ${sessionKey}`, e.message);
      }
    }

    const emptyHistory = {
      messages: [],
      metadata: {
        topicId,
        groupId,
        createdAt: new Date().toISOString()
      }
    };
    this.topicHistories.set(sessionKey, emptyHistory);
    return emptyHistory;
  }

  getSessionInfo(groupId, topicId) {
    const sessionKey = this.generateSessionKey(groupId, topicId);
    return this.sessionStore.get(sessionKey) || null;
  }

  getAllSessions(groupId) {
    const sessions = [];
    this.sessionStore.forEach((value, key) => {
      const parsed = this.parseSessionKey(key);
      if (parsed && parsed.groupId === groupId) {
        sessions.push({ ...value, sessionKey: key });
      }
    });
    return sessions;
  }

  defaultSettings() {
    return {
      maxReplies: 3,
      replyOrder: 'parallel',
      contextWindow: 20,
      groupPrompt: '',
      discussionMode: 'debate',
      maxRounds: 3,
      summaryEnabled: true,
      moderatorEnabled: true,
      requireMention: false,
      maxAgents: 3
    };
  }

  getEffectiveSettings(groupId, context = {}) {
    const group = this.groups.get(groupId);
    const groupSettings = group?.settings || {};
    return {
      ...this.defaultSettings(),
      ...groupSettings
    };
  }

  defaultDiscussionState() {
    return {
      status: 'idle',
      currentRound: 0,
      maxRounds: 3,
      currentSpeakerIndex: 0,
      topic: '',
      participants: [],
      discussionHistory: [],
      summary: null,
      startedAt: null,
      endedAt: null
    };
  }

  startDiscussion(groupId, topic, participants) {
    const group = this.groups.get(groupId);
    if (!group) return null;

    const state = {
      ...this.defaultDiscussionState(),
      status: 'active',
      topic: topic,
      participants: participants,
      currentRound: 1,
      currentSpeakerIndex: 0,
      startedAt: new Date().toISOString()
    };

    this.discussionStates.set(groupId, state);
    console.log(`[Discussion] 开始讨论: ${groupId}, 话题: ${topic}`);
    return state;
  }

  getDiscussionState(groupId) {
    return this.discussionStates.get(groupId) || this.defaultDiscussionState();
  }

  addDiscussionMessage(groupId, agentId, agentName, content, round) {
    const state = this.discussionStates.get(groupId);
    if (!state) return null;

    const timestamp = new Date().toISOString();
    
    state.discussionHistory.push({
      round: round || state.currentRound,
      agentId,
      agentName,
      content,
      timestamp
    });

    this.discussionStates.set(groupId, state);

    const history = this.getHistory(groupId);
    history.messages.push({
      id: 'msg-' + Date.now() + '-' + Math.random().toString(36).substr(2, 9),
      groupId,
      from: { id: agentId, name: agentName, type: 'agent', agentId },
      content,
      timestamp,
      round: round || state.currentRound,
      type: 'discussion'
    });
    this.groupHistories.set(groupId, history);
    this.saveGroup(groupId);

    return state;
  }

  nextSpeaker(groupId) {
    const state = this.discussionStates.get(groupId);
    if (!state || state.status !== 'active') return null;

    state.currentSpeakerIndex++;
    
    if (state.currentSpeakerIndex >= state.participants.length) {
      state.currentSpeakerIndex = 0;
      state.currentRound++;
      
      if (state.currentRound > state.maxRounds) {
        state.status = 'summarizing';
        console.log(`[Discussion] 讨论结束，等待总结: ${groupId}`);
      }
    }

    this.discussionStates.set(groupId, state);
    return state;
  }

  endDiscussion(groupId, summary) {
    const state = this.discussionStates.get(groupId);
    if (!state) return null;

    state.status = 'completed';
    state.summary = summary;
    state.endedAt = new Date().toISOString();

    const history = this.getHistory(groupId);
    history.messages.push({
      id: 'discussion-' + Date.now(),
      type: 'discussion',
      topic: state.topic,
      discussionHistory: state.discussionHistory,
      summary: summary,
      participants: state.participants,
      rounds: state.currentRound,
      timestamp: new Date().toISOString()
    });
    this.groupHistories.set(groupId, history);
    this.saveGroup(groupId);

    console.log(`[Discussion] 讨论完成: ${groupId}`);
    return state;
  }

  getCurrentSpeaker(groupId) {
    const state = this.discussionStates.get(groupId);
    if (!state || state.status !== 'active') return null;
    
    return state.participants[state.currentSpeakerIndex];
  }

  getGroupDir() {
    const dir = path.join(this.dataPath, 'groups');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  getPrivateDir(clawId, agentId) {
    const dir = path.join(this.dataPath, 'private', clawId, agentId);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  getGroupFile(groupId) {
    const safeId = this.sanitizeFilename(groupId);
    return path.join(this.getGroupDir(), `${safeId}.json`);
  }

  sanitizeFilename(name) {
    if (!name || typeof name !== 'string') return 'unknown';
    return encodeURIComponent(name).replace(/%/g, '_');
  }

  loadExistingGroups() {
    if (this.useSQLite && this.store) {
      this._loadFromSQLite();
    } else {
      this._loadFromJSON();
    }
  }

  _loadFromSQLite() {
    try {
      const allGroups = this.store.loadAllGroups();
      for (const [groupId, group] of Object.entries(allGroups)) {
        this.groups.set(groupId, group);
        
        const file = this.getGroupFile(groupId);
        if (fs.existsSync(file)) {
          try {
            const data = JSON.parse(fs.readFileSync(file, 'utf8'));
            this.groupHistories.set(groupId, data);
          } catch (e) {
            this.groupHistories.set(groupId, {
              messages: [],
              members: group.members,
              settings: group.settings,
              metadata: { name: group.name, createdAt: group.createdAt }
            });
          }
        }
        
        if (group.topics) {
          Object.keys(group.topics).forEach(topicId => {
            const sessionKey = this.generateSessionKey(groupId, topicId);
            this.sessionStore.set(sessionKey, {
              topicId,
              groupId,
              messageCount: 0,
              lastActivity: new Date().toISOString(),
              createdAt: group.topics[topicId].createdAt
            });
          });
        }
        
        console.log(`[GroupManager] 从 SQLite 恢复群聊: ${groupId} (${group.name})`);
      }
      console.log(`[GroupManager] 从 SQLite 加载了 ${this.groups.size} 个群聊`);
    } catch (e) {
      console.error(`[GroupManager] 从 SQLite 加载失败:`, e.message);
      this._loadFromJSON();
    }
  }

  _loadFromJSON() {
    const dir = this.getGroupDir();
    if (!fs.existsSync(dir)) return;

    fs.readdirSync(dir).forEach(file => {
      if (file.endsWith('.json')) {
        const groupId = file.replace('.json', '');
        try {
          const data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
          if (data.metadata && data.metadata.name) {
            const group = {
              id: groupId,
              name: data.metadata.name,
              members: data.members || [],
              settings: data.settings || this.defaultSettings(),
              topics: data.topics || {},
              createdAt: data.metadata.createdAt || new Date().toISOString()
            };
            this.groups.set(groupId, group);
            this.groupHistories.set(groupId, data);
            
            if (group.topics) {
              Object.keys(group.topics).forEach(topicId => {
                const sessionKey = this.generateSessionKey(groupId, topicId);
                this.sessionStore.set(sessionKey, {
                  topicId,
                  groupId,
                  messageCount: 0,
                  lastActivity: new Date().toISOString(),
                  createdAt: group.topics[topicId].createdAt
                });
              });
            }
            
            console.log(`[GroupManager] 已恢复群聊: ${groupId} (${data.metadata.name})`);
          }
        } catch (e) {
          console.error('[GroupManager] 恢复群聊失败:', file, e.message);
        }
      }
    });
  }

  createGroup(data) {
    const groupId = 'group-' + Date.now();
    const group = {
      id: groupId,
      name: data.name || '未命名群聊',
      members: (data.members || []).map(m => ({
        clawId: m.clawId,
        agentId: m.agentId,
        name: m.name || m.agentId,
        avatar: m.avatar || this.getDefaultAvatar(m.agentId),
        enabled: m.enabled !== false,
        replyMode: m.replyMode || 'auto'
      })),
      settings: {
        ...this.defaultSettings(),
        ...(data.settings || {})
      },
      createdAt: new Date().toISOString()
    };

    this.groups.set(groupId, group);
    this.groupHistories.set(groupId, {
      messages: [],
      members: group.members,
      settings: group.settings,
      metadata: {
        name: group.name,
        createdAt: group.createdAt
      }
    });
    this.saveGroup(groupId);

    console.log(`[GroupManager] 创建群聊: ${groupId} (${group.name}), 成员: ${group.members.length}`);
    return group;
  }

  getDefaultAvatar(agentId) {
    return '';
  }

  getGroup(groupId) {
    return this.groups.get(groupId);
  }

  getAllGroups() {
    return Array.from(this.groups.values()).map(g => ({
      id: g.id,
      name: g.name,
      members: g.members,
      memberCount: g.members.length,
      settings: g.settings,
      createdAt: g.createdAt
    }));
  }

  deleteGroup(groupId) {
    const history = this.groupHistories.get(groupId);
    if (history && history.messages && history.messages.length > 0) {
      const archiveFile = path.join(this.dataPath, `group_${groupId}_archive.json`);
      fs.writeFileSync(archiveFile, JSON.stringify({
        groupId,
        deletedAt: new Date().toISOString(),
        messages: history.messages,
        topics: history.topics || []
      }, null, 2));
      console.log(`[GroupManager] 群聊历史已归档: ${groupId}, 消息数: ${history.messages.length}`);
    }
    
    this.groups.delete(groupId);
    
    if (this.useSQLite && this.store) {
      this.store.deleteGroup(groupId);
    }
    
    const file = this.getGroupFile(groupId);
    if (fs.existsSync(file)) fs.unlinkSync(file);
    
    console.log(`[GroupManager] 删除群聊: ${groupId}, 历史记录已保留`);
  }

  addMember(groupId, member) {
    const group = this.groups.get(groupId);
    if (!group) return null;

    const existing = group.members.find(m => 
      m.clawId === member.clawId && m.agentId === member.agentId
    );
    if (existing) return group;

    group.members.push({
      clawId: member.clawId,
      agentId: member.agentId,
      name: member.name || member.agentId,
      avatar: member.avatar || this.getDefaultAvatar(member.agentId),
      enabled: member.enabled !== false,
      replyMode: member.replyMode || 'auto'
    });

    this.saveGroup(groupId);
    return group;
  }

  removeMember(groupId, clawId, agentId) {
    const group = this.groups.get(groupId);
    if (!group) return null;

    const initialLength = group.members.length;
    group.members = group.members.filter(m => !(m.clawId === clawId && m.agentId === agentId));
    
    if (group.members.length !== initialLength) {
      this.saveGroup(groupId);
    }
    
    return group;
  }

  updateGroupSettings(groupId, settings) {
    const group = this.groups.get(groupId);
    if (!group) return null;

    group.settings = { ...group.settings, ...settings };
    this.saveGroup(groupId);
    return group;
  }

  getHistory(groupId) {
    if (this.groupHistories.has(groupId)) {
      return this.groupHistories.get(groupId);
    }

    const file = this.getGroupFile(groupId);
    if (fs.existsSync(file)) {
      try {
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        this.groupHistories.set(groupId, data);
        return data;
      } catch (e) {
        console.error(`[GroupManager] 加载群聊历史失败: ${groupId}`, e.message);
      }
    }

    const emptyHistory = {
      messages: [],
      members: [],
      settings: this.defaultSettings(),
      metadata: {
        name: '未命名群聊',
        createdAt: new Date().toISOString()
      }
    };
    this.groupHistories.set(groupId, emptyHistory);
    return emptyHistory;
  }

  addMessage(groupId, message) {
    const history = this.getHistory(groupId);
    history.messages.push({
      ...message,
      id: message.id || 'msg-' + Date.now() + '-' + Math.random().toString(36).substr(2, 9),
      timestamp: message.timestamp || new Date().toISOString()
    });
    this.groupHistories.set(groupId, history);
    this.saveGroup(groupId);
    return message;
  }

  saveGroup(groupId) {
    const group = this.groups.get(groupId);
    if (!group) return;

    if (this.useSQLite && this.store) {
      this.store.saveGroup(group);
    }

    const history = this.getHistory(groupId);
    const data = {
      messages: history.messages,
      members: group.members,
      settings: group.settings,
      topics: group.topics,
      metadata: {
        name: group.name,
        createdAt: group.createdAt,
        updatedAt: new Date().toISOString()
      }
    };

    const file = this.getGroupFile(groupId);
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
  }

  loadPrivateHistory(clawId, agentId, chatId = 'default') {
    const dir = this.getPrivateDir(clawId, agentId);
    const file = path.join(dir, `${this.sanitizeFilename(chatId)}.json`);
    
    const key = `${clawId}:${agentId}:${chatId}`;
    if (this.privateHistories.has(key)) {
      return this.privateHistories.get(key);
    }

    if (fs.existsSync(file)) {
      try {
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        this.privateHistories.set(key, data);
        return data;
      } catch (e) {
        console.error(`[GroupManager] 加载私有历史失败: ${key}`, e.message);
      }
    }

    const emptyHistory = {
      messages: [],
      metadata: {
        clawId,
        agentId,
        chatId,
        createdAt: new Date().toISOString()
      }
    };
    this.privateHistories.set(key, emptyHistory);
    return emptyHistory;
  }

  savePrivateHistory(clawId, agentId, chatId, data) {
    const dir = this.getPrivateDir(clawId, agentId);
    const file = path.join(dir, `${this.sanitizeFilename(chatId)}.json`);
    
    const key = `${clawId}:${agentId}:${chatId}`;
    this.privateHistories.set(key, data);
    
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
  }

  getPrivateHistory(clawId, agentId, chatId = 'default') {
    return this.loadPrivateHistory(clawId, agentId, chatId);
  }

  addPrivateMessage(clawId, agentId, chatId, message) {
    const history = this.loadPrivateHistory(clawId, agentId, chatId);
    history.messages.push({
      ...message,
      id: message.id || 'msg-' + Date.now() + '-' + Math.random().toString(36).substr(2, 9),
      timestamp: message.timestamp || new Date().toISOString()
    });
    history.metadata.updatedAt = new Date().toISOString();
    this.savePrivateHistory(clawId, agentId, chatId, history);
    return message;
  }

  deletePrivateHistory(clawId, agentId, chatId) {
    const dir = this.getPrivateDir(clawId, agentId);
    const file = path.join(dir, `${this.sanitizeFilename(chatId)}.json`);
    
    const key = `${clawId}:${agentId}:${chatId}`;
    this.privateHistories.delete(key);
    
    if (fs.existsSync(file)) {
      fs.unlinkSync(file);
    }
  }

  getStats() {
    const groups = this.getAllGroups();
    const totalMessages = groups.reduce((sum, group) => {
      const history = this.getHistory(group.id);
      return sum + (history.messages?.length || 0);
    }, 0);

    return {
      totalGroups: groups.length,
      totalMessages,
      totalMembers: groups.reduce((sum, group) => sum + group.members.length, 0),
      groups: groups
    };
  }

  close() {
    if (this.store) {
      this.store.close();
    }
  }
}

module.exports = GroupManager;
