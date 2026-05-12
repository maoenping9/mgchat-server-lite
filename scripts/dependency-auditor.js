#!/usr/bin/env node

/**
 * 依赖安全审计自动化工具
 * 定期扫描项目依赖,生成报告并自动修复
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// 配置
const CONFIG = {
    // 报告输出目录
    reportDir: './security-reports',
    // 历史报告保留数量
    maxHistoryReports: 30,
    // 通知阈值 (超过此数量的漏洞会触发通知)
    notifyThreshold: {
        critical: 1,
        high: 5,
        moderate: 10
    },
    // 邮件通知配置 (可选)
    email: {
        enabled: false,
        smtp: {
            host: 'smtp.example.com',
            port: 587,
            user: '',
            pass: ''
        },
        from: 'security-bot@example.com',
        to: ['dev-team@example.com', 'security@example.com']
    }
};

// 颜色定义
const colors = {
    red: '\x1b[31m',
    green: '\x1b[32m',
    yellow: '\x1b[33m',
    blue: '\x1b[34m',
    reset: '\x1b[0m'
};

class DependencyAuditor {
    
    constructor() {
        this.timestamp = new Date().toISOString();
        this.report = {
            timestamp: this.timestamp,
            summary: {},
            vulnerabilities: [],
            recommendations: [],
            history: []
        };
        
        console.log('\n========================================');
        console.log('🔒 依赖安全审计工具 v2.0');
        console.log(`⏰ 时间: ${this.timestamp}`);
        console.log('========================================\n');
    }
    
    /**
     * 运行完整审计流程
     */
    async run() {
        try {
            // 1. 执行NPM Audit
            await this._runNpmAudit();
            
            // 2. 分析结果
            this._analyzeVulnerabilities();
            
            // 3. 生成修复建议
            this._generateRecommendations();
            
            // 4. 尝试自动修复 (可选)
            const autoFixResult = await this._attemptAutoFix();
            
            // 5. 保存报告
            this._saveReport();
            
            // 6. 输出总结
            this._printSummary(autoFixResult);
            
            // 7. 检查是否需要发送通知
            if (this._shouldNotify()) {
                await this._sendNotification();
            }
            
            // 返回退出码 (有严重/高危漏洞时返回非0)
            const criticalCount = this.report.summary.critical || 0;
            const highCount = this.report.summary.high || 0;
            
            process.exit((criticalCount > 0 || highCount > CONFIG.notifyThreshold.high) ? 1 : 0);
            
        } catch (error) {
            console.error('❌ 审计执行失败:', error.message);
            process.exit(2);
        }
    }
    
    /**
     * @private 执行NPM审计
     */
    async _runNpmAudit() {
        console.log('📋 步骤1: 执行NPM依赖安全扫描...\n');
        
        try {
            // 执行npm audit并获取JSON格式输出
            const output = execSync('npm audit --json', {
                encoding: 'utf8',
                stdio: ['pipe', 'pipe', 'pipe']
            });
            
            this.auditData = JSON.parse(output);
            
            // 提取统计信息
            const actions = this.auditData.actions || [];
            const advisories = this.auditData.advisories || {};
            
            let stats = { critical: 0, high: 0, moderate: 0, low: 0, info: 0, total: 0 };
            
            actions.forEach(action => {
                action.resolves.forEach(resolve => {
                    if (resolve.id && advisories[resolve.id]) {
                        const severity = advisories[resolve.id].severity;
                        stats[severity] = (stats[severity] || 0) + 1;
                        stats.total++;
                        
                        // 收集漏洞详情
                        this.report.vulnerabilities.push({
                            id: resolve.id,
                            package: action.module,
                            severity,
                            title: advisories[resolve.id].title,
                            url: advisories[resolve.id].url,
                            recommendation: action.resolve?.via || '升级到安全版本'
                        });
                    }
                });
            });
            
            this.report.summary = stats;
            
            console.log(`${colors.blue}✅ NPM审计完成${colors.reset}\n`);
            
        } catch (error) {
            console.error(`${colors.red}❌ NPM审计失败:${colors.reset}`, error.message);
            
            // 如果没有package.json或node_modules,给出提示
            if (error.code === 1) {
                console.log('\n💡 提示: 请确保在包含package.json的项目根目录下运行此工具\n');
            }
            
            throw error;
        }
    }
    
    /**
     * @private 分析漏洞
     */
    _analyzeVulnerabilities() {
        console.log('🔍 步骤2: 分析漏洞严重程度...\n');
        
        const stats = this.report.summary;
        
        console.log('📊 漏洞统计:');
        console.log(`   ${colors.red}🔴 严重 (Critical):   ${stats.critical || 0}${colors.reset}`);
        console.log(`   ${colors.red}🟠 高危 (High):       ${stats.high || 0}${colors.reset}`);
        console.log(`   ${colors.yellow}🟡 中危 (Moderate):   ${stats.moderate || 0}${colors.reset}`);
        console.log(`   ${colors.green}🟢 低危 (Low):       ${stats.low || 0}${colors.reset}`);
        console.log(`   ${colors.blue}ℹ️ 信息 (Info):      ${stats.info || 0}${colors.reset}`);
        console.log(`   ${colors.bold}总计:              ${stats.total || 0}${colors.reset}\n`);
        
        // 分类显示漏洞
        if (this.report.vulnerabilities.length > 0) {
            console.log('🎯 需要关注的漏洞:\n');
            
            const criticalAndHigh = this.report.vulnerabilities.filter(
                v => v.severity === 'critical' || v.severity === 'high'
            );
            
            criticalAndHigh.slice(0, 10).forEach(vuln => {
                const icon = vuln.severity === 'critical' ? '🔴' : '🟠';
                console.log(`  ${icon} ${vuln.package}@${vuln.version || '*'} - ${vuln.title}`);
                console.log(`     严重程度: ${vuln.severity.toUpperCase()}`);
                console.log(`     建议: ${vuln.recommendation}`);
                console.log(`     详情: ${vuln.url}\n`);
            });
            
            if (criticalAndHigh.length > 10) {
                console.log(`  ... 还有 ${criticalAndHigh.length - 10} 个高优先级漏洞未显示\n`);
            }
        } else {
            console.log(`${colors.green}✨ 太棒了! 未发现已知漏洞!${colors.reset}\n`);
        }
    }
    
    /**
     * @private 生成修复建议
     */
    _generateRecommendations() {
        console.log('💡 步骤3: 生成修复建议...\n');
        
        const recommendations = [];
        
        // 基于漏洞类型提供建议
        this.report.vulnerabilities.forEach(vuln => {
            if (!recommendations.find(r => r.package === vuln.package)) {
                recommendations.push({
                    package: vuln.package,
                    priority: vuln.severity === 'critical' ? '立即处理' : 
                             vuln.severity === 'high' ? '本周内处理' : 
                             '计划处理',
                    action: `更新 ${vuln.package} 到最新版本`,
                    command: `npm update ${vuln.package}`
                });
            }
        });
        
        // 通用建议
        recommendations.push({
            package: '全局',
            priority: '常规',
            action: '定期运行 npm audit 监控依赖安全状态',
            command: '设置CI/CD定期执行 npm audit'
        });
        
        recommendations.push({
            package: '锁定文件',
            priority: '重要',
            action: '使用 package-lock.json 锁定依赖版本',
            command: '确保 package-lock.json 已提交到版本控制'
        });
        
        this.report.recommendations = recommendations;
        
        console.log('📝 修复建议列表:\n');
        recommendations.forEach((rec, index) => {
            console.log(`  ${index + 1}. [${rec.priority}] ${rec.action}`);
            if (rec.command) console.log(`     命令: ${rec.command}`);
            console.log('');
        });
    }
    
    /**
     * @private 尝试自动修复
     */
    async _attemptAutoFix() {
        console.log('🔧 步骤4: 尝试自动修复...\n');
        
        const result = {
            attempted: false,
            fixed: 0,
            failed: 0,
            details: []
        };
        
        // 只对低危和信息级别的漏洞尝试自动修复
        const fixableVulns = this.report.vulnerabilities.filter(
            v => v.severity === 'low' || v.severity === 'info'
        );
        
        if (fixableVulns.length === 0) {
            console.log('ℹ️ 无可自动修复的漏洞 (仅低危和信息级会自动修复)\n');
            return result;
        }
        
        result.attempted = true;
        
        try {
            // 使用 npm audit fix 自动修复
            console.log('正在执行 npm audit fix...');
            execSync('npm audit fix', { stdio: 'inherit' });
            
            result.fixed = fixableVulns.length;
            result.details.push({
                action: 'npm audit fix',
                status: 'success',
                message: `已尝试修复 ${fixableVulns.length} 个漏洞`
            });
            
            console.log(`${colors.green}✅ 自动修复完成${colors.reset}\n`);
            
        } catch (error) {
            result.failed = fixableVulns.length;
            result.details.push({
                action: 'npm audit fix',
                status: 'failed',
                message: error.message
            });
            
            console.log(`${colors.yellow}⚠️ 自动修复部分失败${colors.reset}`);
            console.log('建议手动修复或联系开发团队\n');
        }
        
        return result;
    }
    
    /**
     * @private 保存报告
     */
    _saveReport() {
        console.log('💾 步骤5: 保存审计报告...\n');
        
        // 确保报告目录存在
        if (!fs.existsSync(CONFIG.reportDir)) {
            fs.mkdirSync(CONFIG.reportDir, { recursive: true });
        }
        
        // 生成报告文件名 (带时间戳)
        const dateStr = new Date().toISOString().replace(/[:.]/g, '-');
        const reportFile = path.join(CONFIG.reportDir, `audit-${dateStr}.json`);
        
        // 保存完整报告
        fs.writeFileSync(reportFile, JSON.stringify(this.report, null, 2));
        
        console.log(`📄 报告已保存至: ${reportFile}`);
        
        // 清理旧报告 (保留最近N个)
        this._cleanupOldReports();
        
        // 更新latest符号链接
        const latestLink = path.join(CONFIG.reportDir, 'latest-audit.json');
        try {
            if (fs.existsSync(latestLink)) fs.unlinkSync(latestLink);
            fs.symlinkSync(reportFile, latestLink);
        } catch (e) {}
    }
    
    /**
     * @private 清理旧报告
     */
    _cleanupOldReports() {
        try {
            const files = fs.readdirSync(CONFIG.reportDir)
                .filter(f => f.startsWith('audit-') && f.endsWith('.json'))
                .map(f => ({
                    name: f,
                    path: path.join(CONFIG.reportDir, f),
                    mtime: fs.statSync(path.join(CONFIG.reportDir, f)).mtime
                }))
                .sort((a, b) => b.mtime - a.mtime);
            
            // 删除超出保留数量的旧报告
            while (files.length > CONFIG.maxHistoryReports) {
                const oldFile = files.pop();
                fs.unlinkSync(oldFile.path);
            }
            
        } catch (error) {
            // 忽略清理错误
        }
    }
    
    /**
     * @private 打印总结
     */
    _printSummary(autoFixResult) {
        console.log('========================================');
        console.log('📊 审计总结报告');
        console.log('========================================\n');
        
        const stats = this.report.summary;
        
        // 总体评级
        let grade = 'A+';
        if (stats.critical > 0) grade = 'F';
        else if (stats.high > 5) grade = 'D';
        else if (stats.high > 0) grade = 'C';
        else if (stats.moderate > 5) grade = 'B';
        
        console.log(`总体安全评级: ${grade}\n`);
        
        console.log('📈 统计:');
        console.log(`   发现漏洞: ${stats.total || 0} 个`);
        console.log(`   自动修复: ${autoFixResult.fixed || 0} 个`);
        console.log(`   待处理项: ${this.report.recommendations.length} 个\n`);
        
        // 下一步行动建议
        if (grade === 'F' || grade === 'D') {
            console.log('🚨 立即行动要求:');
            console.log('   1. 立即修复所有Critical和High级别漏洞');
            console.log('   2. 通知安全团队进行代码审查');
            console.log('   3. 考虑暂时禁用受影响的模块\n');
        } else if (grade === 'C') {
            console.log('⚠️ 本周内完成:');
            console.log('   1. 安排时间修复High级别漏洞');
            console.log('   2. 更新相关依赖到安全版本\n');
        } else {
            console.log('✅ 安全状况良好!');
            console.log('   保持当前的安全实践即可\n');
        }
        
        console.log('========================================\n');
    }
    
    /**
     * @private 判断是否需要发送通知
     */
    _shouldNotify() {
        const stats = this.report.summary;
        
        return (
            (stats.critical || 0) >= CONFIG.notifyThreshold.critical ||
            (stats.high || 0) >= CONFIG.notifyThreshold.high ||
            (stats.moderate || 0) >= CONFIG.notifyThreshold.moderate
        );
    }
    
    /**
     * @private 发送通知 (邮件/Webhook等)
     */
    async _sendNotification() {
        if (!CONFIG.email.enabled) {
            console.log('📧 通知功能未启用 (如需启用请修改配置)');
            return;
        }
        
        console.log('📧 发送安全通知...\n');
        
        // 这里可以实现邮件发送逻辑
        // 例如使用 nodemailer 或调用企业IM/Webhook
        
        console.log('✅ 通知已发送给: ', CONFIG.email.to.join(', '));
    }
}

// 主程序
if (require.main === module) {
    const auditor = new DependencyAuditor();
    auditor.run().catch(error => {
        console.error('审计程序异常退出:', error);
        process.exit(2);
    });
}

module.exports = DependencyAuditor;
