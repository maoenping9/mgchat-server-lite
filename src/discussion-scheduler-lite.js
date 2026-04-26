class DiscussionSchedulerLite {
  constructor(groupManager, options = {}) {
    this.groupManager = groupManager;
    this.discussions = new Map();
    this.timers = new Map();
    this.maxRounds = options.maxRounds || 3;
    this.replyDelay = options.replyDelay || 2000;
    this.onMessage = options.onMessage || null;
    this.onComplete = options.onComplete || null;
  }

  startDiscussion(groupId, topic, participants) {
    if (!topic || !participants || participants.length === 0) {
      console.error('[DiscussionSchedulerLite] 缺少话题或参与者');
      return null;
    }

    if (this.discussions.has(groupId)) {
      console.warn(`[DiscussionSchedulerLite] 群聊 ${groupId} 已有进行中的讨论`);
      return null;
    }

    const enabledParticipants = participants.filter(p => p.enabled !== false);
    if (enabledParticipants.length === 0) {
      console.error('[DiscussionSchedulerLite] 没有可用的参与者');
      return null;
    }

    const discussion = {
      id: `discussion-${Date.now()}`,
      groupId,
      topic,
      participants: enabledParticipants,
      currentRound: 1,
      maxRounds: this.maxRounds,
      currentSpeakerIndex: 0,
      status: 'active',
      messages: [],
      startedAt: new Date().toISOString(),
      roundHistory: []
    };

    this.discussions.set(groupId, discussion);
    console.log(`[DiscussionSchedulerLite] 开始讨论: ${groupId}, 话题: ${topic}`);

    this.scheduleNextSpeaker(groupId);

    return discussion;
  }

  scheduleNextSpeaker(groupId) {
    const discussion = this.discussions.get(groupId);
    if (!discussion || discussion.status !== 'active') return;

    const currentTimer = this.timers.get(groupId);
    if (currentTimer) {
      clearTimeout(currentTimer);
    }

    const timer = setTimeout(() => {
      this.promptSpeaker(groupId);
    }, this.replyDelay);

    this.timers.set(groupId, timer);
  }

  async promptSpeaker(groupId) {
    const discussion = this.discussions.get(groupId);
    if (!discussion || discussion.status !== 'active') return;

    const speaker = discussion.participants[discussion.currentSpeakerIndex];
    if (!speaker) {
      this.advanceDiscussion(groupId);
      return;
    }

    const context = this.buildContext(discussion);
    const prompt = this.buildPrompt(discussion, speaker, context);

    console.log(`[DiscussionSchedulerLite] 轮到 ${speaker.name} 发言 (轮次 ${discussion.currentRound})`);

    if (this.onMessage) {
      await this.onMessage({
        type: 'discussion_prompt',
        groupId,
        discussionId: discussion.id,
        speaker,
        prompt,
        round: discussion.currentRound,
        context
      });
    }
  }

  buildContext(discussion) {
    const recentMessages = discussion.messages.slice(-10);
    return recentMessages.map(m => `${m.speakerName}: ${m.content}`).join('\n');
  }

  buildPrompt(discussion, speaker, context) {
    const otherParticipants = discussion.participants
      .filter(p => p.agentId !== speaker.agentId)
      .map(p => p.name)
      .join('、');

    let prompt = `你正在参与一个关于"${discussion.topic}"的讨论。\n\n`;
    prompt += `其他参与者: ${otherParticipants}\n\n`;

    if (context) {
      prompt += `最近的讨论内容:\n${context}\n\n`;
    }

    prompt += `现在轮到你发言了。请针对"${discussion.topic}"发表你的观点，或者回应其他参与者的发言。`;
    prompt += `\n\n注意: 这是第 ${discussion.currentRound} 轮，共 ${discussion.maxRounds} 轮。`;

    return prompt;
  }

  addMessage(groupId, speakerId, content) {
    const discussion = this.discussions.get(groupId);
    if (!discussion || discussion.status !== 'active') return null;

    const speaker = discussion.participants.find(p => p.agentId === speakerId);
    if (!speaker) return null;

    const message = {
      id: `msg-${Date.now()}`,
      speakerId,
      speakerName: speaker.name,
      content,
      round: discussion.currentRound,
      timestamp: new Date().toISOString()
    };

    discussion.messages.push(message);

    if (!discussion.roundHistory[discussion.currentRound - 1]) {
      discussion.roundHistory[discussion.currentRound - 1] = [];
    }
    discussion.roundHistory[discussion.currentRound - 1].push(message);

    console.log(`[DiscussionSchedulerLite] ${speaker.name} 发言: ${content.substring(0, 50)}...`);

    this.advanceDiscussion(groupId);

    return message;
  }

  advanceDiscussion(groupId) {
    const discussion = this.discussions.get(groupId);
    if (!discussion || discussion.status !== 'active') return;

    discussion.currentSpeakerIndex++;

    if (discussion.currentSpeakerIndex >= discussion.participants.length) {
      discussion.currentSpeakerIndex = 0;
      discussion.currentRound++;

      if (discussion.currentRound > discussion.maxRounds) {
        this.completeDiscussion(groupId);
        return;
      }

      console.log(`[DiscussionSchedulerLite] 进入第 ${discussion.currentRound} 轮`);
    }

    this.scheduleNextSpeaker(groupId);
  }

  completeDiscussion(groupId) {
    const discussion = this.discussions.get(groupId);
    if (!discussion) return;

    discussion.status = 'completed';
    discussion.endedAt = new Date().toISOString();

    const summary = this.generateSummary(discussion);
    discussion.summary = summary;

    console.log(`[DiscussionSchedulerLite] 讨论完成: ${groupId}`);

    if (this.onComplete) {
      this.onComplete({
        type: 'discussion_complete',
        groupId,
        discussionId: discussion.id,
        summary,
        messages: discussion.messages
      });
    }

    this.cleanup(groupId);

    return discussion;
  }

  generateSummary(discussion) {
    const participantStats = {};
    discussion.participants.forEach(p => {
      participantStats[p.agentId] = {
        name: p.name,
        messageCount: 0,
        totalLength: 0
      };
    });

    discussion.messages.forEach(msg => {
      if (participantStats[msg.speakerId]) {
        participantStats[msg.speakerId].messageCount++;
        participantStats[msg.speakerId].totalLength += msg.content.length;
      }
    });

    const keyPoints = this.extractKeyPoints(discussion.messages);

    return {
      topic: discussion.topic,
      rounds: discussion.currentRound - 1,
      totalMessages: discussion.messages.length,
      duration: this.calculateDuration(discussion.startedAt, discussion.endedAt),
      participantStats,
      keyPoints
    };
  }

  extractKeyPoints(messages) {
    const points = [];
    const seenContent = new Set();

    messages.forEach(msg => {
      const sentences = msg.content.split(/[。！？.!?]/).filter(s => s.trim().length > 10);
      sentences.forEach(sentence => {
        const trimmed = sentence.trim();
        if (!seenContent.has(trimmed) && points.length < 5) {
          seenContent.add(trimmed);
          points.push({
            speaker: msg.speakerName,
            point: trimmed
          });
        }
      });
    });

    return points;
  }

  calculateDuration(startedAt, endedAt) {
    const start = new Date(startedAt).getTime();
    const end = new Date(endedAt).getTime();
    const seconds = Math.floor((end - start) / 1000);
    
    if (seconds < 60) return `${seconds}秒`;
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;
    return `${minutes}分${remainingSeconds}秒`;
  }

  getDiscussion(groupId) {
    return this.discussions.get(groupId);
  }

  pauseDiscussion(groupId) {
    const discussion = this.discussions.get(groupId);
    if (!discussion || discussion.status !== 'active') return false;

    discussion.status = 'paused';
    const timer = this.timers.get(groupId);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(groupId);
    }

    console.log(`[DiscussionSchedulerLite] 讨论暂停: ${groupId}`);
    return true;
  }

  resumeDiscussion(groupId) {
    const discussion = this.discussions.get(groupId);
    if (!discussion || discussion.status !== 'paused') return false;

    discussion.status = 'active';
    this.scheduleNextSpeaker(groupId);

    console.log(`[DiscussionSchedulerLite] 讨论继续: ${groupId}`);
    return true;
  }

  cancelDiscussion(groupId) {
    const discussion = this.discussions.get(groupId);
    if (!discussion) return false;

    discussion.status = 'cancelled';
    discussion.endedAt = new Date().toISOString();

    this.cleanup(groupId);

    console.log(`[DiscussionSchedulerLite] 讨论取消: ${groupId}`);
    return true;
  }

  cleanup(groupId) {
    const timer = this.timers.get(groupId);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(groupId);
    }
    this.discussions.delete(groupId);
  }

  getActiveDiscussions() {
    const active = [];
    this.discussions.forEach((discussion, groupId) => {
      if (discussion.status === 'active') {
        active.push({
          groupId,
          topic: discussion.topic,
          currentRound: discussion.currentRound,
          participantCount: discussion.participants.length,
          messageCount: discussion.messages.length
        });
      }
    });
    return active;
  }

  setMaxRounds(maxRounds) {
    this.maxRounds = Math.max(1, Math.min(10, maxRounds));
  }

  setReplyDelay(delayMs) {
    this.replyDelay = Math.max(500, Math.min(30000, delayMs));
  }
}

module.exports = DiscussionSchedulerLite;
