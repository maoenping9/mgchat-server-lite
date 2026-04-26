#!/bin/bash

# 修复 SKILL.md 文件下载脚本

BASE_URL="https://cdn.jsdelivr.net/gh/msitarzewski/agency-agents"
SKILLS_DIR="/mnt/mep/mgchat/storage-lite/skills/installed"

# 部门和角色列表
declare -A DEPARTMENTS=(
    ["engineering"]="frontend-developer backend-architect mobile-app-builder ai-engineer devops-automator rapid-prototyper senior-developer security-engineer autonomous-optimization-architect embedded-firmware-engineer incident-response-commander solidity-smart-contract-engineer technical-writer threat-detection-engineer wechat-mini-program-developer code-reviewer database-optimizer git-workflow-master software-architect sre ai-data-remediation-engineer data-engineer feishu-integration-developer"
    ["design"]="brand-guardian image-prompt-engineer inclusive-visuals-specialist ui-designer ux-architect ux-researcher visual-storyteller whimsy-injector"
    ["marketing"]="app-store-optimizer baidu-seo-specialist bilibili-content-strategist book-co-author carousel-growth-engine china-ecommerce-operator content-creator cross-border-ecommerce douyin-strategist growth-hacker instagram-curator kuaishou-strategist linkedin-content-creator livestream-commerce-coach podcast-strategist private-domain-operator reddit-community-builder seo-specialist short-video-editing-coach social-media-strategist tiktok-strategist twitter-engager wechat-official-account weibo-strategist xiaohongshu-specialist zhihu-strategist"
    ["testing"]="accessibility-auditor api-tester evidence-collector performance-benchmarker reality-checker test-results-analyzer tool-evaluator workflow-optimizer"
    ["product"]="behavioral-nudge-engine feedback-synthesizer sprint-prioritizer trend-researcher"
    ["support"]="analytics-reporter executive-summary-generator finance-tracker infrastructure-maintainer legal-compliance-checker support-responder"
    ["sales"]="account-strategist coach deal-strategist discovery-coach engineer outbound-strategist pipeline-analyst proposal-strategist"
    ["specialized"]="cultural-intelligence-strategist developer-advocate document-generator mcp-builder model-qa"
)

echo "========================================"
echo "修复 SKILL.md 文件下载"
echo "========================================"
echo ""

total=0
success=0
failed=0

for dept in "${!DEPARTMENTS[@]}"; do
    roles="${DEPARTMENTS[$dept]}"
    echo ">>> 处理 $dept 部门"
    
    for role in $roles; do
        skill_slug="agency-${dept}-${role}"
        skill_dir="${SKILLS_DIR}/${skill_slug}"
        source_url="${BASE_URL}/${dept}/${dept}-${role}.md"
        target_file="${skill_dir}/SKILL.md"
        
        ((total++))
        
        if curl -sL --connect-timeout 10 "${source_url}" -o "${target_file}" 2>/dev/null; then
            if [ -s "${target_file}" ]; then
                echo "  ✓ ${skill_slug}"
                ((success++))
            else
                echo "  ✗ ${skill_slug} (文件为空)"
                ((failed++))
            fi
        else
            echo "  ✗ ${skill_slug} (下载失败)"
            ((failed++))
        fi
    done
    echo ""
done

echo "========================================"
echo "修复完成！"
echo "总计: ${total} 个文件"
echo "成功: ${success} 个"
echo "失败: ${failed} 个"
echo "========================================"
