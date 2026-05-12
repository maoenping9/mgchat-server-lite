const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const cron = require('node-cron');

const userDataService = require('./user-data-service');
const DB_PATH = path.join(process.env.DATA_PATH || './data', 'mgchat-multiuser.db');

class SkillAggregatorService {
    
    constructor() {
        this.isRunning = false;
        this.lastRunTime = null;
        this.scheduler = null;
    }
    
    /**
     * 启动定时归集任务 (每天凌晨2点执行)
     */
    startScheduledAggregation() {
        if (this.scheduler) {
            console.warn('[SkillAgg] 定时任务已在运行中');
            return;
        }
        
        // 每天 02:00 执行
        this.scheduler = cron.schedule('0 2 * * *', async () => {
            console.log('[SkillAgg] ⏰ 定时Skill归集任务开始...');
            try {
                await this.aggregateAllUserSkills('system');
                console.log('[SkillAgg] ✅ 定时归集完成');
            } catch (error) {
                console.error('[SkillAgg] ❌ 定时归集失败:', error.message);
            }
        }, {
            scheduled: true,
            timezone: "Asia/Shanghai"
        });
        
        console.log('[SkillAgg] ⏰ 定时归集任务已启动 (每天 02:00)');
    }
    
    /**
     * 停止定时任务
     */
    stopScheduledAggregation() {
        if (this.scheduler) {
            this.scheduler.stop();
            this.scheduler = null;
            console.log('[SkillAgg] 定时归集任务已停止');
        }
    }
    
    /**
     * 归集所有用户的Skills到Admin总库
     * @param {string} aggregatedBy - 归集执行者ID (system 或 admin userId)
     */
    async aggregateAllUserSkills(aggregatedBy = 'system') {
        if (this.isRunning) {
            throw new Error('归集任务正在运行中,请稍后再试');
        }
        
        this.isRunning = true;
        this.lastRunTime = new Date();
        
        const results = {
            totalUsers: 0,
            totalSkillsProcessed: 0,
            added: 0,
            updated: 0,
            skipped: 0,
            errors: 0,
            details: []
        };
        
        try {
            // 获取所有活跃用户
            const database = new Database(DB_PATH);
            database.pragma('journal_mode = WAL');
            
            try {
                const users = database.prepare(
                    "SELECT id, username FROM users WHERE status = 'active'"
                ).all();
                
                results.totalUsers = users.length;
                
                // 遍历每个用户的Skills
                for (const user of users) {
                    try {
                        const userResult = await this._aggregateUserSkills(
                            user.id,
                            user.username,
                            aggregatedBy
                        );
                        
                        results.totalSkillsProcessed += userResult.processed;
                        results.added += userResult.added;
                        results.updated += userResult.updated;
                        results.skipped += userResult.skipped;
                        results.errors += userResult.errors;
                        
                        results.details.push({
                            userId: user.id,
                            username: user.username,
                            ...userResult
                        });
                        
                    } catch (error) {
                        results.errors++;
                        results.details.push({
                            userId: user.id,
                            username: user.username,
                            error: error.message
                        });
                        
                        console.error(`[SkillAgg] 处理用户 ${user.username} 失败:`, error.message);
                    }
                }
                
                console.log('[SkillAgg] 归集汇总:', {
                    用户数: results.totalUsers,
                    处理Skills: results.totalSkillsProcessed,
                    新增: results.added,
                    更新: results.updated,
                    跳过: results.skipped,
                    错误: results.errors
                });
                
            } finally {
                // 确保数据库连接一定关闭
                database.close();
            }
            
        } catch (error) {
            console.error('[SkillAgg] 归集过程出错:', error.message);
            throw error;
        } finally {
            this.isRunning = false;
        }
        
        return results;
    }
    
    /**
     * 归集单个用户的Skills
     * @private
     */
    async _aggregateUserSkills(userId, username, aggregatedBy) {
        const result = {
            processed: 0,
            added: 0,
            updated: 0,
            skipped: 0,
            errors: 0
        };
        
        // 获取用户的Skills列表
        const userSkills = userDataService.listUserSkills(userId);
        result.processed = userSkills.length;
        
        const libraryPath = userDataService.getAdminSkillLibraryPath();
        
        // 确保总库目录存在
        if (!fs.existsSync(libraryPath)) {
            fs.mkdirSync(libraryPath, { recursive: true });
        }
        
        for (const skill of userSkills) {
            try {
                const aggregationResult = this._copySkillToLibrary(
                    skill,
                    userId,
                    username,
                    libraryPath,
                    aggregatedBy
                );
                
                // 记录到数据库
                this._logAggregation({
                    sourceUserId: userId,
                    skillName: skill.name,
                    skillPath: skill.path,
                    action: aggregationResult.action,
                    reason: aggregationResult.reason,
                    aggregatedBy
                });
                
                if (aggregationResult.action === 'added') result.added++;
                else if (aggregationResult.action === 'updated') result.updated++;
                else if (aggregationResult.action === 'skipped') result.skipped++;
                
            } catch (error) {
                result.errors++;
                console.error(`[SkillAgg] 处理Skill ${skill.name} 失败:`, error.message);
                
                // 记录错误
                this._logAggregation({
                    sourceUserId: userId,
                    skillName: skill.name,
                    skillPath: skill.path,
                    action: 'error',
                    reason: error.message,
                    aggregatedBy
                });
            }
        }
        
        return result;
    }
    
    /**
     * 复制Skill到总库 (带去重逻辑)
     * @private
     */
    _copySkillToLibrary(skill, userId, username, libraryPath, aggregatedBy) {
        const destPath = path.join(libraryPath, skill.name);
        
        // 检查是否已存在
        if (fs.existsSync(destPath)) {
            // 比较更新时间
            const existingManifestPath = path.join(destPath, 'manifest.json');
            let existingUpdatedAt = null;
            
            if (fs.existsSync(existingManifestPath)) {
                try {
                    const existingManifest = JSON.parse(
                        fs.readFileSync(existingManifestPath, 'utf8')
                    );
                    existingUpdatedAt = existingManifest.aggregatedAt;
                } catch (e) {}
            }
            
            // 如果源Skill更新时间较新,则更新
            if (existingUpdatedAt && new Date(skill.updatedAt) <= new Date(existingUpdatedAt)) {
                return {
                    action: 'skipped',
                    reason: '总库中的版本已是最新'
                };
            }
            
            // 删除旧版本,复制新版本
            fs.rmSync(destPath, { recursive: true, force: true });
            fs.cpSync(skill.path, destPath, { recursive: true });
            
            // 更新manifest
            this._updateLibraryManifest(destPath, userId, username, aggregatedBy);
            
            return {
                action: 'updated',
                reason: `源Skill有更新 (${skill.updatedAt})`
            };
        }
        
        // 不存在,直接复制
        fs.cpSync(skill.path, destPath, { recursive: true });
        
        // 创建/更新manifest
        this._updateLibraryManifest(destPath, userId, username, aggregatedBy);
        
        return {
            action: 'added',
            reason: '首次归集'
        };
    }
    
    /**
     * 更新总库中Skill的manifest文件
     * @private
     */
    _updateLibraryManifest(skillPath, sourceUserId, sourceUsername, aggregatedBy) {
        const manifestPath = path.join(skillPath, 'manifest.json');
        
        let manifest = {};
        if (fs.existsSync(manifestPath)) {
            try {
                manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
            } catch (e) {}
        }
        
        // 记录来源用户
        if (!manifest.sourceUsers) {
            manifest.sourceUsers = [];
        }
        
        const sourceInfo = {
            userId: sourceUserId,
            username: sourceUsername,
            contributedAt: new Date().toISOString()
        };
        
        // 去重添加来源用户
        const exists = manifest.sourceUsers.some(u => u.userId === sourceUserId);
        if (!exists) {
            manifest.sourceUsers.push(sourceInfo);
        } else {
            // 更新已有用户的贡献时间
            const idx = manifest.sourceUsers.findIndex(u => u.userId === sourceUserId);
            if (idx >= 0) {
                manifest.sourceUsers[idx].contributedAt = sourceInfo.contributedAt;
            }
        }
        
        // 记录归集信息
        manifest.aggregatedAt = new Date().toISOString();
        manifest.lastAggregatedBy = aggregatedBy;
        
        fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
    }
    
    /**
     * 记录归集日志到数据库
     * @private
     */
    _logAggregation(logEntry) {
        try {
            const database = new Database(DB_PATH);
            database.pragma('journal_mode = WAL');
            
            database.prepare(`
                INSERT INTO skill_aggregation_log 
                (executed_at, source_user_id, skill_name, skill_path, action, reason, aggregated_by)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            `).run(
                Math.floor(Date.now() / 1000),
                logEntry.sourceUserId,
                logEntry.skillName,
                logEntry.skillPath,
                logEntry.action,
                logEntry.reason || null,
                logEntry.aggregatedBy
            );
            
            database.close();
        } catch (error) {
            console.error('[SkillAgg] 写入日志失败:', error.message);
        }
    }
    
    /**
     * 查询归集日志
     */
    getAggregationLogs(options = {}) {
        const database = new Database(DB_PATH);
        database.pragma('journal_mode = WAL');
        
        const page = options.page || 1;
        const limit = options.limit || 50;
        const offset = (page - 1) * limit;
        
        let whereClause = '';
        const params = [];
        
        if (options.userId) {
            whereClause = 'WHERE source_user_id = ?';
            params.push(options.userId);
        }
        
        if (options.action) {
            whereClause += (whereClause ? ' AND' : 'WHERE') + ' action = ?';
            params.push(options.action);
        }
        
        const logs = database.prepare(`
            SELECT l.*, u.username
            FROM skill_aggregation_log l
            LEFT JOIN users u ON u.id = l.source_user_id
            ${whereClause}
            ORDER BY l.executed_at DESC
            LIMIT ? OFFSET ?
        `).all(...params, limit, offset);
        
        const total = database.prepare(`
            SELECT COUNT(*) as count FROM skill_aggregation_log l
            ${whereClause.replace(/l\./g, '')}
        `).get(...params).count;
        
        database.close();
        
        return {
            logs,
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit)
        };
    }
    
    /**
     * 获取归集统计信息
     */
    getStatistics() {
        const database = new Database(DB_PATH);
        database.pragma('journal_mode = WAL');
        
        const stats = database.prepare(`
            SELECT 
                COUNT(*) as total_logs,
                SUM(CASE WHEN action = 'added' THEN 1 ELSE 0 END) as total_added,
                SUM(CASE WHEN action = 'updated' THEN 1 ELSE 0 END) as total_updated,
                SUM(CASE WHEN action = 'skipped' THEN 1 ELSE 0 END) as total_skipped,
                SUM(CASE WHEN action = 'error' THEN 1 ELSE 0 END) as total_errors,
                MAX(executed_at) as last_execution
            FROM skill_aggregation_log
        `).get();
        
        database.close();
        
        return {
            ...stats,
            isRunning: this.isRunning,
            lastRunTime: this.lastRunTime?.toISOString() || null,
            schedulerActive: !!this.scheduler
        };
    }
}

module.exports = new SkillAggregatorService();
