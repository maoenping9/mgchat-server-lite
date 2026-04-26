#!/bin/bash

# Agency Agents 批量导入脚本
# 从 GitHub 下载所有角色并转换为技能包格式

BASE_URL="https://cdn.jsdelivr.net/gh/msitarzewski/agency-agents"
SKILLS_DIR="/mnt/mep/mgchat/storage-lite/skills/installed"

# 部门映射
declare -A DEPARTMENTS=(
    ["engineering"]="engineering"
    ["design"]="design"
    ["marketing"]="marketing"
    ["testing"]="testing"
    ["product"]="product"
    ["support"]="support"
    ["sales"]="sales"
    ["specialized"]="specialized"
)

# 部门中文名
declare -A DEPT_NAMES=(
    ["engineering"]="工程部"
    ["design"]="设计部"
    ["marketing"]="营销部"
    ["testing"]="测试部"
    ["product"]="产品部"
    ["support"]="支持部"
    ["sales"]="销售部"
    ["specialized"]="专业部"
)

# 角色列表
ENGINEERING=(
    "frontend-developer"
    "backend-architect"
    "mobile-app-builder"
    "ai-engineer"
    "devops-automator"
    "rapid-prototyper"
    "senior-developer"
    "security-engineer"
    "autonomous-optimization-architect"
    "embedded-firmware-engineer"
    "incident-response-commander"
    "solidity-smart-contract-engineer"
    "technical-writer"
    "threat-detection-engineer"
    "wechat-mini-program-developer"
    "code-reviewer"
    "database-optimizer"
    "git-workflow-master"
    "software-architect"
    "sre"
    "ai-data-remediation-engineer"
    "data-engineer"
    "feishu-integration-developer"
)

DESIGN=(
    "brand-guardian"
    "image-prompt-engineer"
    "inclusive-visuals-specialist"
    "ui-designer"
    "ux-architect"
    "ux-researcher"
    "visual-storyteller"
    "whimsy-injector"
)

MARKETING=(
    "app-store-optimizer"
    "baidu-seo-specialist"
    "bilibili-content-strategist"
    "book-co-author"
    "carousel-growth-engine"
    "china-ecommerce-operator"
    "content-creator"
    "cross-border-ecommerce"
    "douyin-strategist"
    "growth-hacker"
    "instagram-curator"
    "kuaishou-strategist"
    "linkedin-content-creator"
    "livestream-commerce-coach"
    "podcast-strategist"
    "private-domain-operator"
    "reddit-community-builder"
    "seo-specialist"
    "short-video-editing-coach"
    "social-media-strategist"
    "tiktok-strategist"
    "twitter-engager"
    "wechat-official-account"
    "weibo-strategist"
    "xiaohongshu-specialist"
    "zhihu-strategist"
)

TESTING=(
    "accessibility-auditor"
    "api-tester"
    "evidence-collector"
    "performance-benchmarker"
    "reality-checker"
    "test-results-analyzer"
    "tool-evaluator"
    "workflow-optimizer"
)

PRODUCT=(
    "behavioral-nudge-engine"
    "feedback-synthesizer"
    "sprint-prioritizer"
    "trend-researcher"
)

SUPPORT=(
    "analytics-reporter"
    "executive-summary-generator"
    "finance-tracker"
    "infrastructure-maintainer"
    "legal-compliance-checker"
    "support-responder"
)

SALES=(
    "account-strategist"
    "coach"
    "deal-strategist"
    "discovery-coach"
    "engineer"
    "outbound-strategist"
    "pipeline-analyst"
    "proposal-strategist"
)

SPECIALIZED=(
    "cultural-intelligence-strategist"
    "developer-advocate"
    "document-generator"
    "mcp-builder"
    "model-qa"
)

# 创建技能包
create_skill() {
    local dept=$1
    local role=$2
    local skill_slug="agency-${dept}-${role}"
    local skill_dir="${SKILLS_DIR}/${skill_slug}"
    
    echo "创建: ${skill_slug}"
    
    mkdir -p "${skill_dir}"
    
    # 下载原始 MD 文件
    local source_url="${BASE_URL}/${dept}/${dept}-${role}.md"
    curl -sL "${source_url}" -o "${skill_dir}/SKILL.md" 2>/dev/null
    
    # 提取角色名称（从文件名）
    local role_name=$(echo "${role}" | sed 's/-/ /g' | sed 's/\b\(.\)/\u\1/g')
    
    # 创建 _meta.json
    cat > "${skill_dir}/_meta.json" << EOF
{
  "slug": "${skill_slug}",
  "name": "${role_name}",
  "type": "agency-agent",
  "department": "${dept}",
  "source": "agency-agents",
  "author": "Michael Sitarzewski",
  "github": "https://github.com/msitarzewski/agency-agents",
  "originalFile": "${dept}-${role}.md"
}
EOF
    
    echo "  ✓ ${skill_slug}"
}

# 主函数
main() {
    echo "========================================"
    echo "Agency Agents 批量导入"
    echo "========================================"
    echo ""
    
    # 导入工程部
    echo ">>> 导入工程部 (${#ENGINEERING[@]} 个角色)"
    for role in "${ENGINEERING[@]}"; do
        create_skill "engineering" "${role}"
    done
    echo ""
    
    # 导入设计部
    echo ">>> 导入设计部 (${#DESIGN[@]} 个角色)"
    for role in "${DESIGN[@]}"; do
        create_skill "design" "${role}"
    done
    echo ""
    
    # 导入营销部
    echo ">>> 导入营销部 (${#MARKETING[@]} 个角色)"
    for role in "${MARKETING[@]}"; do
        create_skill "marketing" "${role}"
    done
    echo ""
    
    # 导入测试部
    echo ">>> 导入测试部 (${#TESTING[@]} 个角色)"
    for role in "${TESTING[@]}"; do
        create_skill "testing" "${role}"
    done
    echo ""
    
    # 导入产品部
    echo ">>> 导入产品部 (${#PRODUCT[@]} 个角色)"
    for role in "${PRODUCT[@]}"; do
        create_skill "product" "${role}"
    done
    echo ""
    
    # 导入支持部
    echo ">>> 导入支持部 (${#SUPPORT[@]} 个角色)"
    for role in "${SUPPORT[@]}"; do
        create_skill "support" "${role}"
    done
    echo ""
    
    # 导入销售部
    echo ">>> 导入销售部 (${#SALES[@]} 个角色)"
    for role in "${SALES[@]}"; do
        create_skill "sales" "${role}"
    done
    echo ""
    
    # 导入专业部
    echo ">>> 导入专业部 (${#SPECIALIZED[@]} 个角色)"
    for role in "${SPECIALIZED[@]}"; do
        create_skill "specialized" "${role}"
    done
    echo ""
    
    # 统计
    local total=$((${#ENGINEERING[@]} + ${#DESIGN[@]} + ${#MARKETING[@]} + ${#TESTING[@]} + ${#PRODUCT[@]} + ${#SUPPORT[@]} + ${#SALES[@]} + ${#SPECIALIZED[@]}))
    
    echo "========================================"
    echo "导入完成！"
    echo "总计: ${total} 个角色"
    echo "========================================"
}

main "$@"
