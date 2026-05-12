/**
 * 数据库连接池管理器
 * 优化数据库连接的创建、复用和生命周期管理
 */

const Database = require('better-sqlite3');
const path = require('path');

// 配置
const CONFIG = {
    // 最大连接数
    maxConnections: 10,
    // 连接空闲超时 (ms) - 超过此时间的空闲连接会被回收
    idleTimeout: 30000,
    // 健康检查间隔 (ms)
    healthCheckInterval: 60000
};

class DatabasePool {
    
    constructor(dbPath) {
        this.dbPath = dbPath;
        this.connections = new Map();       // 活跃连接池
        this.availableConnections = [];     // 可用连接队列
        this.connectionCount = 0;           // 当前总连接数
        
        // 定时任务ID
        this.healthCheckTimer = null;
        this.cleanupTimer = null;
        
        // 统计信息
        this.stats = {
            created: 0,      // 创建的总连接数
            reused: 0,       // 复用的次数
            destroyed: 0,    // 销毁的连接数
            errors: 0        // 错误次数
        };
        
        console.log(`[DBPool] 初始化连接池 (最大${CONFIG.maxConnections}个连接)`);
        
        // 启动健康检查定时任务
        this._startHealthCheck();
        
        // 启动清理定时任务
        this._startCleanup();
    }
    
    /**
     * 获取一个数据库连接 (从池中复用或创建新的)
     */
    getConnection() {
        // 尝试从可用连接队列获取
        while (this.availableConnections.length > 0) {
            const conn = this.availableConnections.pop();
            
            if (this._isConnectionHealthy(conn)) {
                conn.lastUsed = Date.now();
                this.stats.reused++;
                
                return conn.db;
            } else {
                // 不健康的连接,销毁并继续查找
                this._destroyConnection(conn);
            }
        }
        
        // 没有可用连接,创建新连接
        if (this.connectionCount < CONFIG.maxConnections) {
            return this._createConnection();
        }
        
        // 达到最大连接数,等待或返回错误
        throw new Error('数据库连接池已满,请稍后重试');
    }
    
    /**
     * 归还连接到池中
     */
    releaseConnection(db) {
        // 查找对应的连接对象
        let connInfo = null;
        for (const [key, value] of this.connections.entries()) {
            if (value.db === db) {
                connInfo = value;
                break;
            }
        }
        
        if (!connInfo) {
            // 未知的连接,直接关闭
            try { db.close(); } catch (e) {}
            return;
        }
        
        // 标记为可用
        connInfo.inUse = false;
        connInfo.lastUsed = Date.now();
        this.availableConnections.push(connInfo);
    }
    
    /**
     * 执行查询 (自动管理连接)
     */
    query(sql, params = []) {
        const db = this.getConnection();
        
        try {
            if (params.length > 0) {
                return db.prepare(sql).run(...params);
            } else {
                return db.prepare(sql).run();
            }
        } finally {
            this.releaseConnection(db);
        }
    }
    
    /**
     * 执行查询并返回结果集 (自动管理连接)
     */
    queryAll(sql, params = []) {
        const db = this.getConnection();
        
        try {
            if (params.length > 0) {
                return db.prepare(sql).all(...params);
            } else {
                return db.prepare(sql).all();
            }
        } finally {
            this.releaseConnection(db);
        }
    }
    
    /**
     * 执行查询返回单行 (自动管理连接)
     */
    queryGet(sql, params = []) {
        const db = this.getConnection();
        
        try {
            if (params.length > 0) {
                return db.prepare(sql).get(...params);
            } else {
                return db.prepare(sql).get();
            }
        } finally {
            this.releaseConnection(db);
        }
    }
    
    /**
     * 在事务中执行多个操作 (自动管理连接)
     */
    transaction(callback) {
        const db = this.getConnection();
        
        try {
            db.pragma('journal_mode = WAL');
            
            const result = db.transaction(() => callback(db))();
            
            return result;
        } finally {
            this.releaseConnection(db);
        }
    }
    
    /**
     * 获取连接池统计信息
     */
    getStats() {
        return {
            ...this.stats,
            currentConnections: this.connectionCount,
            availableConnections: this.availableConnections.length,
            utilizationRate: (
                ((this.connectionCount - this.availableConnections.length) / 
                 Math.max(1, this.connectionCount) * 100).toFixed(2) + '%'
            )
        };
    }
    
    /**
     * 关闭所有连接并销毁连接池
     */
    destroy() {
        console.log('[DBPool] 销毁连接池...');
        
        // 停止定时任务
        if (this.healthCheckTimer) clearInterval(this.healthCheckTimer);
        if (this.cleanupTimer) clearInterval(this.cleanupTimer);
        
        // 销毁所有连接
        for (const conn of this.connections.values()) {
            this._destroyConnection(conn);
        }
        
        this.connections.clear();
        this.availableConnections = [];
        this.connectionCount = 0;
        
        console.log('[DBPool] ✅ 连接池已销毁');
        console.log(`   创建: ${this.stats.created}`);
        console.log(`   复用: ${this.stats.reused}`);
        console.log(`   销毁: ${this.stats.destroyed}`);
        console.log(`   错误: ${this.stats.errors}`);
    }
    
    /**
     * @private 创建新连接
     */
    _createConnection() {
        try {
            const db = new Database(this.dbPath);
            db.pragma('journal_mode = WAL');
            db.pragma('foreign_keys = ON');
            
            const connId = `conn_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
            const connInfo = {
                id: connId,
                db,
                createdAt: Date.now(),
                lastUsed: Date.now(),
                inUse: true
            };
            
            this.connections.set(connId, connInfo);
            this.connectionCount++;
            this.stats.created++;
            
            return db;
            
        } catch (error) {
            this.stats.errors++;
            console.error('[DBPool] 创建连接失败:', error.message);
            throw error;
        }
    }
    
    /**
     * @private 销毁单个连接
     */
    _destroyConnection(connInfo) {
        try {
            if (connInfo && connInfo.db) {
                connInfo.db.close();
            }
        } catch (error) {
            console.warn('[DBPool] 关闭连接出错:', error.message);
        }
        
        if (connInfo) {
            this.connections.delete(connInfo.id);
            this.connectionCount--;
            this.stats.destroyed++;
        }
    }
    
    /**
     * @private 检查连接是否健康
     */
    _isConnectionHealthy(connInfo) {
        try {
            // 简单的健康检查: 执行一个快速查询
            connInfo.db.prepare('SELECT 1').get();
            return true;
        } catch (error) {
            return false;
        }
    }
    
    /**
     * @private 启动健康检查定时任务
     */
    _startHealthCheck() {
        this.healthCheckTimer = setInterval(() => {
            const stats = this.getStats();
            
            // 记录日志 (每10次记录一次)
            if (Math.random() < 0.1) {
                console.log(`[DBPool Health] ${JSON.stringify(stats)}`);
            }
            
            // 如果利用率过高,发出警告
            const utilization = parseFloat(stats.utilizationRate);
            if (utilization > 80) {
                console.warn(`[DBPool] ⚠️ 连接池利用率过高: ${stats.utilizationRate}%`);
            }
            
        }, CONFIG.healthCheckInterval);
    }
    
    /**
     * @private 启动清理定时任务
     */
    _startCleanup() {
        this.cleanupTimer = setInterval(() => {
            const now = Date.now();
            const toDestroy = [];
            
            // 查找超时的空闲连接
            for (let i = 0; i < this.availableConnections.length; i++) {
                const conn = this.availableConnections[i];
                
                if (now - conn.lastUsed > CONFIG.idleTimeout) {
                    toDestroy.push(i);
                }
            }
            
            // 销毁超时连接 (从后往前删除避免索引问题)
            for (let i = toDestroy.length - 1; i >= 0; i--) {
                const conn = this.availableConnections.splice(toDestroy[i], 1)[0];
                this._destroyConnection(conn);
            }
            
            if (toDestroy.length > 0) {
                console.log(`[DBPool Cleanup] 回收了 ${toDestroy.length} 个空闲连接`);
            }
            
        }, CONFIG.idleTimeout / 2);  // 清理频率为空闲超时的一半
    }
}

module.exports = DatabasePool;
