class FormatConverter {
  constructor() {
    this.categoryMapping = {
      'preferences': 'preferences',
      'entities': 'entities',
      'events': 'events',
      'cases': 'cases',
      'patterns': 'patterns',
      'profile': 'profile'
    };
  }

  openVikingToPro(ovData, options = {}) {
    const memories = [];
    const { sessionId, agentId, clawId } = options;

    if (ovData.l1?.preferences) {
      for (const [key, values] of Object.entries(ovData.l1.preferences)) {
        memories.push({
          category: 'preferences',
          scope: `user:${clawId}`,
          abstract: `${key}: ${Array.isArray(values) ? values.join(', ') : values}`,
          overview: `## ${key}\n\n用户偏好: ${Array.isArray(values) ? values.join('、') : values}`,
          content: `用户在 ${key} 方面表现出以下偏好: ${Array.isArray(values) ? values.join('、') : values}`,
          metadata: {
            source: 'openviking',
            sessionId,
            agentId,
            originalKey: key
          }
        });
      }
    }

    if (ovData.l1?.topics && Array.isArray(ovData.l1.topics)) {
      for (const topic of ovData.l1.topics) {
        memories.push({
          category: 'entities',
          scope: `user:${clawId}`,
          abstract: `讨论主题: ${topic}`,
          overview: `## 讨论主题\n\n- ${topic}`,
          content: `用户在对话中讨论过"${topic}"相关内容`,
          metadata: {
            source: 'openviking',
            sessionId,
            agentId,
            type: 'topic'
          }
        });
      }
    }

    if (ovData.l1?.summary) {
      memories.push({
        category: 'events',
        scope: `user:${clawId}`,
        abstract: `会话摘要: ${ovData.l1.summary.substring(0, 50)}...`,
        overview: `## 会话摘要\n\n${ovData.l1.summary}`,
        content: ovData.l1.summary,
        metadata: {
          source: 'openviking',
          sessionId,
          agentId,
          type: 'session_summary'
        }
      });
    }

    if (ovData.l2?.knowledge && Array.isArray(ovData.l2.knowledge)) {
      for (const item of ovData.l2.knowledge) {
        const category = this.classifyKnowledge(item);
        memories.push({
          category,
          scope: `user:${clawId}`,
          abstract: item.abstract || item.content?.substring(0, 50) || '',
          overview: item.summary || `## 知识条目\n\n${item.content?.substring(0, 200) || ''}`,
          content: item.content || '',
          metadata: {
            source: 'openviking',
            sessionId,
            agentId,
            originalId: item.id,
            originalCategory: item.category
          }
        });
      }
    }

    return memories;
  }

  proToOpenViking(proMemories) {
    const l1 = { preferences: {}, context: {}, summary: '', topics: [] };
    const l2 = { knowledge: [], history: [], skills: [] };

    for (const mem of proMemories) {
      switch (mem.category) {
        case 'preferences':
          const prefMatch = mem.abstract.match(/^(.+?):\s*(.+)$/);
          if (prefMatch) {
            const [, key, value] = prefMatch;
            l1.preferences[key] = value.split(',').map(v => v.trim());
          }
          break;
        case 'entities':
          if (mem.metadata?.type === 'topic') {
            l1.topics.push(mem.abstract.replace('讨论主题: ', ''));
          }
          l2.knowledge.push({
            id: mem.id || `ent_${Date.now()}`,
            content: mem.content,
            abstract: mem.abstract,
            category: 'entity'
          });
          break;
        case 'events':
          if (mem.metadata?.type === 'session_summary') {
            l1.summary = mem.content;
          }
          l2.knowledge.push({
            id: mem.id || `evt_${Date.now()}`,
            content: mem.content,
            abstract: mem.abstract,
            category: 'event'
          });
          break;
        case 'cases':
        case 'patterns':
          l2.knowledge.push({
            id: mem.id || `${mem.category.slice(0, 3)}_${Date.now()}`,
            content: mem.content,
            abstract: mem.abstract,
            category: mem.category
          });
          break;
      }
    }

    return { l1, l2 };
  }

  classifyKnowledge(item) {
    const content = (item.content || '').toLowerCase();
    const abstract = (item.abstract || '').toLowerCase();
    const text = `${content} ${abstract}`;

    if (text.includes('问题') && (text.includes('解决') || text.includes('方案'))) {
      return 'cases';
    }
    if (text.includes('流程') || text.includes('步骤') || text.includes('模式')) {
      return 'patterns';
    }
    if (text.includes('项目') || text.includes('公司') || text.includes('人名')) {
      return 'entities';
    }
    if (text.includes('决定') || text.includes('完成') || text.includes('发布')) {
      return 'events';
    }
    return 'entities';
  }

  mergeMemories(existing, incoming) {
    const merged = [...existing];
    const existingAbstracts = new Set(existing.map(m => m.abstract?.toLowerCase()));

    for (const mem of incoming) {
      const abstractLower = mem.abstract?.toLowerCase();
      if (!existingAbstracts.has(abstractLower)) {
        merged.push(mem);
        existingAbstracts.add(abstractLower);
      }
    }

    return merged;
  }
}

module.exports = { FormatConverter };
