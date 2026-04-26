class AgentRouter {
  constructor(skillsManager) {
    this.skillsManager = skillsManager;
  }

  resolveRouting(message, group, strategy = 'all') {
    const members = (group.members || []).filter(m => m.enabled !== false);
    
    if (members.length === 0) {
      return { targetMembers: [], reason: '无可用成员' };
    }

    switch (strategy) {
      case 'skill-match':
        return this._skillMatch(message, members, group);
      case 'coordinator':
        return this._coordinatorMode(message, group, members);
      case 'round-robin':
        return this._roundRobin(group, members);
      case 'parallel':
        return { targetMembers: members, reason: '并行回复模式' };
      case 'mention':
        return this._mentionMode(message, members, group);
      default:
        return { targetMembers: members, reason: '全员回复模式' };
    }
  }

  _skillMatch(message, members, group) {
    if (!this.skillsManager) {
      return { targetMembers: members, reason: '技能管理器不可用，全员回复' };
    }

    try {
      const matchResult = this.skillsManager.testMatch(message);
      
      if (!matchResult || !matchResult.templates || matchResult.templates.length === 0) {
        return { targetMembers: members, reason: '无技能匹配，全员回复' };
      }

      const scores = members.map(member => {
        let score = 0;
        let matchedSkills = [];
        
        try {
          const memberSkills = this.skillsManager.getSkillBindings(
            member.clawId, 
            member.agentId
          );
          
          for (const matched of matchResult.templates) {
            if (memberSkills.includes(matched.template?.id) || 
                memberSkills.includes(matched.template?.slug)) {
              score += matched.score || 1;
              matchedSkills.push(matched.template?.name || matched.template?.id);
            }
          }
        } catch (e) {
          console.error(`[AgentRouter] 获取成员技能失败:`, e.message);
        }
        
        return { member, score, matchedSkills };
      });

      scores.sort((a, b) => b.score - a.score);
      const matched = scores.filter(s => s.score > 0).slice(0, 2);

      if (matched.length === 0) {
        return { targetMembers: members, reason: '无技能匹配，全员回复' };
      }

      return {
        targetMembers: matched.map(m => m.member),
        reason: `技能匹配: ${matched.map(m => `${m.member.name}(${m.matchedSkills.join(',')})`).join(', ')}`
      };
    } catch (e) {
      console.error(`[AgentRouter] 技能匹配失败:`, e.message);
      return { targetMembers: members, reason: '技能匹配失败，全员回复' };
    }
  }

  _coordinatorMode(message, group, members) {
    const coordinatorId = group.settings?.coordinatorId;
    
    let coordinator = null;
    if (coordinatorId) {
      coordinator = members.find(m => 
        m.agentId === coordinatorId || 
        m.clawId === coordinatorId ||
        `${m.clawId}:${m.agentId}` === coordinatorId
      );
    }
    
    if (!coordinator && members.length > 0) {
      coordinator = members[0];
    }
    
    if (!coordinator) {
      return { targetMembers: members, reason: '无协调人，全员回复' };
    }

    const otherMembers = members.filter(m => m !== coordinator);
    
    return {
      targetMembers: [coordinator],
      reason: `协调人模式: ${coordinator.name}`,
      coordinatorMessage: this._buildCoordinatorPrompt(message, otherMembers, coordinator)
    };
  }

  _roundRobin(group, members) {
    const index = (group.settings?.roundRobinIndex || 0) % members.length;
    const target = members[index];
    
    return {
      targetMembers: [target],
      reason: `轮询模式: ${target.name}`,
      nextIndex: (index + 1) % members.length
    };
  }

  _mentionMode(message, members, group) {
    const mentionPattern = /@([^\s@]+)/g;
    const mentions = [];
    let match;
    
    while ((match = mentionPattern.exec(message)) !== null) {
      mentions.push(match[1].toLowerCase());
    }
    
    if (mentions.length === 0) {
      const requireMention = group.settings?.requireMention;
      if (requireMention) {
        return { targetMembers: [], reason: '需要 @ 提及才回复' };
      }
      return { targetMembers: members, reason: '无提及，全员回复' };
    }

    const mentioned = members.filter(m => {
      const nameLower = (m.name || '').toLowerCase();
      const agentIdLower = (m.agentId || '').toLowerCase();
      return mentions.some(mention => 
        nameLower.includes(mention) || 
        agentIdLower.includes(mention) ||
        mention.includes(nameLower) ||
        mention.includes(agentIdLower)
      );
    });

    if (mentioned.length === 0) {
      return { targetMembers: members, reason: '提及的成员不存在，全员回复' };
    }

    return {
      targetMembers: mentioned,
      reason: `被提及: ${mentioned.map(m => m.name).join(', ')}`
    };
  }

  _buildCoordinatorPrompt(message, members, coordinator) {
    const memberList = members.map(m => 
      `- ${m.name} (${m.agentId}): ${m.description || '无描述'}`
    ).join('\n');

    return `[协调人模式]
你是一个协调人，负责决定哪些成员应该参与回复用户的消息。

用户消息: "${message}"

可用成员:
${memberList}

请分析用户需求，决定:
1. 是否需要其他成员参与
2. 如果需要，指定哪些成员 (使用 @成员名 格式)
3. 如果不需要，直接回复用户

回复格式:
- 如果需要其他成员: @成员名1 @成员名2 [你的补充说明]
- 如果不需要其他成员: 直接回复用户`;
  }

  updateGroupRoutingIndex(group, nextIndex) {
    if (!group.settings) {
      group.settings = {};
    }
    group.settings.roundRobinIndex = nextIndex;
  }
}

module.exports = { AgentRouter };
