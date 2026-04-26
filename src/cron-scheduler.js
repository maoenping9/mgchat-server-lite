const cronParser = require('cron-parser');

class CronScheduler {
  constructor(options = {}) {
    this.jobs = new Map();
    this.store = options.store;
    this.eventBus = options.eventBus;
    this.timers = new Map();
  }

  schedule(config) {
    const job = {
      id: config.id || `cron-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      name: config.name || 'Unnamed Job',
      schedule: config.schedule,
      payload: config.payload || {},
      agentId: config.agentId || null,
      clawId: config.clawId || null,
      enabled: config.enabled !== false,
      lastRun: null,
      nextRun: this._calcNextRun(config.schedule),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    this.jobs.set(job.id, job);
    
    if (this.store) {
      this.store.saveCronJob(job);
    }
    
    this._scheduleJob(job);
    console.log(`[CronScheduler] 创建任务: ${job.id} (${job.name}), 下次执行: ${job.nextRun}`);
    return job;
  }

  _calcNextRun(schedule) {
    if (!schedule) return null;
    
    try {
      if (schedule.kind === 'every' && schedule.everyMs) {
        return new Date(Date.now() + schedule.everyMs).toISOString();
      }
      
      if (schedule.kind === 'cron' && schedule.expr) {
        const interval = cronParser.parseExpression(schedule.expr);
        return interval.next().toISOString();
      }
      
      if (schedule.kind === 'at' && schedule.at) {
        return new Date(schedule.at).toISOString();
      }
    } catch (e) {
      console.error(`[CronScheduler] 计算下次执行时间失败:`, e.message);
    }
    
    return null;
  }

  _scheduleJob(job) {
    if (!job.enabled || !job.nextRun) return;

    const existingTimer = this.timers.get(job.id);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }

    const nextRunTime = new Date(job.nextRun).getTime();
    const delay = Math.max(0, nextRunTime - Date.now());

    if (delay > 2147483647) {
      console.warn(`[CronScheduler] 任务 ${job.id} 延迟超过最大值，将在 24 小时后重新调度`);
      const timer = setTimeout(() => {
        this._rescheduleJob(job.id);
      }, 86400000);
      this.timers.set(job.id, timer);
      return;
    }

    const timer = setTimeout(async () => {
      if (!this.jobs.has(job.id)) return;
      
      try {
        await this._executeJob(job);
        job.lastRun = new Date().toISOString();
        job.nextRun = this._calcNextRun(job.schedule);
        
        if (this.store) {
          this.store.updateCronJobLastRun(job.id, job.lastRun);
          this.store.updateCronJobNextRun(job.id, job.nextRun);
        }
        
        this.jobs.set(job.id, job);
        this._scheduleJob(job);
      } catch (err) {
        console.error(`[CronScheduler] 任务 ${job.id} 执行失败:`, err.message);
      }
    }, delay);
    
    this.timers.set(job.id, timer);
  }

  _rescheduleJob(jobId) {
    const job = this.jobs.get(jobId);
    if (job) {
      job.nextRun = this._calcNextRun(job.schedule);
      this._scheduleJob(job);
    }
  }

  async _executeJob(job) {
    console.log(`[CronScheduler] 执行任务: ${job.id} (${job.name})`);
    
    if (this.eventBus) {
      this.eventBus.emit('event', {
        type: 'cron.trigger',
        jobId: job.id,
        jobName: job.name,
        agentId: job.agentId,
        clawId: job.clawId,
        payload: job.payload,
        timestamp: new Date().toISOString()
      });
    }
    
    if (this.store) {
      this.store.appendEvent({
        type: 'cron.trigger',
        jobId: job.id,
        jobName: job.name,
        payload: job.payload
      }, job.agentId);
    }
  }

  list() {
    return Array.from(this.jobs.values()).map(job => ({
      id: job.id,
      name: job.name,
      schedule: job.schedule,
      enabled: job.enabled,
      lastRun: job.lastRun,
      nextRun: job.nextRun,
      agentId: job.agentId,
      clawId: job.clawId
    }));
  }

  get(jobId) {
    return this.jobs.get(jobId);
  }

  remove(jobId) {
    const timer = this.timers.get(jobId);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(jobId);
    }
    
    const result = this.jobs.delete(jobId);
    
    if (result && this.store) {
      this.store.deleteCronJob(jobId);
    }
    
    console.log(`[CronScheduler] 删除任务: ${jobId}`);
    return result;
  }

  enable(jobId) {
    const job = this.jobs.get(jobId);
    if (!job) return null;
    
    job.enabled = true;
    job.updatedAt = new Date().toISOString();
    job.nextRun = this._calcNextRun(job.schedule);
    
    if (this.store) {
      this.store.saveCronJob(job);
    }
    
    this._scheduleJob(job);
    return job;
  }

  disable(jobId) {
    const job = this.jobs.get(jobId);
    if (!job) return null;
    
    job.enabled = false;
    job.updatedAt = new Date().toISOString();
    
    const timer = this.timers.get(jobId);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(jobId);
    }
    
    if (this.store) {
      this.store.saveCronJob(job);
    }
    
    return job;
  }

  loadFromStore() {
    if (!this.store) return;
    
    try {
      const jobs = this.store.loadAllCronJobs();
      for (const job of jobs) {
        this.jobs.set(job.id, job);
        
        if (job.enabled && job.nextRun) {
          const nextRunTime = new Date(job.nextRun).getTime();
          if (nextRunTime > Date.now()) {
            this._scheduleJob(job);
          } else {
            job.nextRun = this._calcNextRun(job.schedule);
            this._scheduleJob(job);
          }
        }
      }
      console.log(`[CronScheduler] 从存储加载了 ${jobs.length} 个任务`);
    } catch (e) {
      console.error(`[CronScheduler] 从存储加载失败:`, e.message);
    }
  }

  close() {
    for (const [jobId, timer] of this.timers) {
      clearTimeout(timer);
    }
    this.timers.clear();
    this.jobs.clear();
  }
}

module.exports = { CronScheduler };
