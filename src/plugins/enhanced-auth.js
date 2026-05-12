/**
 * 增强插件: 多用户管理 + Hermes对话 + Admin功能
 * 
 * 加载方式: 在 mgchat-server-lite.js 末尾 require('./plugins/enhanced-auth')()
 * 
 * 特点:
 *   - 完全可选,加载失败不影响核心功能
 *   - 不修改任何现有代码
 *   - 通过增量方式注册新路由
 *   - 启动定时任务 (Skill归集)
 */

const path = require('path');
const express = require('express');

module.exports = function() {
    console.log('\n========================================');
    console.log('📦 加载增强插件: 多用户管理 + Hermes对话 + Admin功能');
    console.log('========================================\n');
    
    let loadedModules = [];
    let failedModules = [];
    
    // 创建独立的Express应用实例
    const pluginApp = express();
    pluginApp.use(express.json());
    
    try {
        // 1. 加载认证路由
        const authRoutes = require('../routes/auth-routes');
        pluginApp.use('/api/auth', authRoutes);
        loadedModules.push('✅ /api/auth/*     - 多用户认证系统');
        
    } catch (error) {
        failedModules.push('❌ 认证模块加载失败');
        console.error('[Plugin] Auth Routes Error:', error.message);
    }
    
    try {
        // 2. 加载会话管理路由
        const sessionRoutes = require('../routes/session-routes');
        pluginApp.use('/api/sessions', sessionRoutes);
        loadedModules.push('✅ /api/sessions/*  - 会话管理系统');
        
    } catch (error) {
        failedModules.push('❌ 会话管理模块加载失败');
        console.error('[Plugin] Session Routes Error:', error.message);
    }
    
    try {
        // 3. 加载Admin管理路由
        const adminRoutes = require('../routes/admin-routes');
        pluginApp.use('/api/admin', adminRoutes);
        loadedModules.push('✅ /api/admin/*     - Admin管理功能');
        
    } catch (error) {
        failedModules.push('❌ Admin模块加载失败');
        console.error('[Plugin] Admin Routes Error:', error.message);
    }
    
    try {
        // 4. 加载Hermes聊天API
        const hermesChatApi = require('../routes/hermes-chat-api');
        pluginApp.use('/api/chat', hermesChatApi);
        loadedModules.push('✅ /api/chat/*       - Hermes风格流式聊天');
        
    } catch (error) {
        failedModules.push('❌ Hermes聊天模块加载失败');
        console.error('[Plugin] Hermes Chat Error:', error.message);
    }
    
    try {
        // 5. 启动Skill归集定时任务
        const skillAggregatorService = require('../services/skill-aggregator-service');
        skillAggregatorService.startScheduledAggregation();
        loadedModules.push('✅ Skill归集定时任务 (每天02:00)');
        
    } catch (error) {
        failedModules.push('❌ Skill归集任务启动失败');
        console.error('[Plugin] Skill Aggregator Error:', error.message);
    }
    
    // 将Express应用注册到全局插件路由表
    global.pluginApp = pluginApp;
    
    // 输出加载结果
    console.log('\n📦 成功加载的模块:');
    loadedModules.forEach(mod => console.log(`   ${mod}`));
    
    if (failedModules.length > 0) {
        console.log('\n⚠️  加载失败的模块 (非致命):');
        failedModules.forEach(mod => console.log(`   ${mod}`));
    }
    
    console.log('\n💡 所有原有接口保持不变:\n');
    console.log('   🟢 ws://localhost:8015          - WebSocket 聊天');
    console.log('   🟢 GET  /api/health           - 健康检查');
    console.log('   🟢 GET  /api/vk/*             - OpenViking');
    console.log('   🟢 GET  /api/agents           - 智能体列表');
    console.log('   🟢 ... 其他原有 API ...\n');
    
    console.log('🔵 新增的管理接口:\n');
    console.log('   🔵 POST /api/auth/signup      - 用户注册');
    console.log('   🔵 POST /api/auth/signin      - 用户登录');
    console.log('   🔵 GET  /api/sessions         - 会话列表 (需认证)');
    console.log('   🔵 POST /api/chat/stream      - Hermes流式聊天 (需认证)');
    console.log('   🔵 GET  /api/admin/users      - 用户管理 (需Admin)');
    console.log('   🔵 PUT  /api/admin/users/:id/agent-config - 配置用户Agent');
    console.log('   🔵 POST /api/admin/skills/aggregate - Skill归集\n');
    
    const isSuccess = failedModules.length === 0;
    
    if (isSuccess) {
        console.log('✨ 所有增强模块加载成功!\n');
    } else {
        console.log(`⚠️  ${failedModules.length} 个模块加载失败 (核心功能正常)\n`);
    }
    
    return isSuccess;
};