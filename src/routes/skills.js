const { successResponse, errorResponse, jsonResponse, parseRequestBody } = require('../utils/response');
const { log } = require('../utils/logger');

function registerSkillsRoutes(options) {
  const { skillsManager, DATA_PATH } = options;

  return async (req, res, url) => {
    if (url.pathname === '/api/skills' && req.method === 'GET') {
      const skills = skillsManager.getAllTemplates();
      return jsonResponse(res, { success: true, skills });
    }

    if (url.pathname === '/api/skillhub/search' && req.method === 'GET') {
      const query = url.searchParams.get('q') || url.searchParams.get('query');
      if (!query) {
        return errorResponse(res, '缺少搜索关键词', 400);
      }
      const result = await skillsManager.searchSkillhub(query);
      return jsonResponse(res, { success: true, query, ...result });
    }

    if (url.pathname === '/api/skillhub/install' && req.method === 'POST') {
      try {
        const body = await parseRequestBody(req);
        const { slug } = body;
        if (!slug) {
          return errorResponse(res, '缺少技能 slug', 400);
        }
        const result = await skillsManager.installSkill(slug);
        return jsonResponse(res, result);
      } catch (e) {
        return errorResponse(res, e.message, 400);
      }
    }

    if (url.pathname === '/api/skillhub/proxy-install' && req.method === 'POST') {
      try {
        const body = await parseRequestBody(req);
        const { slug, clawId, agentId, autoBind } = body;
        if (!slug) {
          return errorResponse(res, '缺少技能 slug', 400);
        }
        const installResult = await skillsManager.installSkill(slug);
        if (installResult.success && autoBind && clawId && agentId) {
          skillsManager.addSkillBinding(clawId, agentId, slug);
          installResult.autoBound = true;
        }
        return jsonResponse(res, installResult);
      } catch (e) {
        return errorResponse(res, e.message, 400);
      }
    }

    if (url.pathname === '/api/skillhub/installed' && req.method === 'GET') {
      const skills = skillsManager.getInstalledSkills();
      return jsonResponse(res, { success: true, skills });
    }

    if (url.pathname === '/api/skillhub/categories' && req.method === 'GET') {
      const result = skillsManager.getSkillhubCategories();
      return jsonResponse(res, { success: true, categories: result.categories || {}, names: result.names || {} });
    }

    if (url.pathname === '/api/skillhub/trending' && req.method === 'GET') {
      const source = url.searchParams.get('source') || 'all';
      const result = await skillsManager.getTrendingSkills(source);
      return jsonResponse(res, result);
    }

    if (url.pathname === '/api/skillhub/sources' && req.method === 'GET') {
      const sources = skillsManager.getSkillSources();
      return jsonResponse(res, { success: true, sources });
    }

    if (url.pathname === '/api/skillhub/search-multi' && req.method === 'GET') {
      const query = url.searchParams.get('q') || url.searchParams.get('query');
      if (!query) {
        return errorResponse(res, '缺少搜索关键词', 400);
      }
      const result = await skillsManager.searchMultiSource(query);
      return jsonResponse(res, { success: true, query, ...result });
    }

    if (url.pathname === '/api/skillhub/bindings' && req.method === 'GET') {
      const clawId = url.searchParams.get('clawId');
      const agentId = url.searchParams.get('agentId');
      if (clawId && agentId) {
        const skills = skillsManager.getSkillBindings(clawId, agentId);
        return jsonResponse(res, { success: true, clawId, agentId, skills });
      } else {
        const bindings = skillsManager.loadBindings();
        return jsonResponse(res, { success: true, bindings });
      }
    }

    if (url.pathname === '/api/skillhub/bindings' && req.method === 'POST') {
      try {
        const body = await parseRequestBody(req);
        const { clawId, agentId, skills } = body;
        if (!clawId || !agentId || !Array.isArray(skills)) {
          return errorResponse(res, '缺少必要参数', 400);
        }
        const result = skillsManager.setSkillBindings(clawId, agentId, skills);
        return jsonResponse(res, result);
      } catch (e) {
        return errorResponse(res, e.message, 400);
      }
    }

    if (url.pathname.match(/^\/api\/skillhub\/skills\/[^\/]+$/) && req.method === 'DELETE') {
      const slug = url.pathname.split('/').pop();
      const result = await skillsManager.uninstallSkill(slug);
      return jsonResponse(res, result);
    }

    if (url.pathname === '/api/skills/agency' && req.method === 'GET') {
      const allSkills = skillsManager.getInstalledSkills();
      const agencyAgents = allSkills.filter(s => s.type === 'agency-agent');
      return jsonResponse(res, { success: true, agents: agencyAgents, total: agencyAgents.length });
    }

    if (url.pathname === '/api/skills/agency/by-department' && req.method === 'GET') {
      const allSkills = skillsManager.getInstalledSkills();
      const byDepartment = {};
      for (const skill of allSkills.filter(s => s.type === 'agency-agent')) {
        const dept = skill.department || 'other';
        if (!byDepartment[dept]) byDepartment[dept] = [];
        byDepartment[dept].push(skill);
      }
      return jsonResponse(res, { success: true, byDepartment });
    }

    if (url.pathname === '/api/skills/agency/departments' && req.method === 'GET') {
      const departmentNames = {
        'engineering': '工程部', 'design': '设计部', 'marketing': '营销部',
        'testing': '测试部', 'product': '产品部', 'analysis': '数据分析部',
        'finance': '财务部', 'legal': '法务部', 'management': '管理层', 'other': '其他'
      };
      const allSkills = skillsManager.getInstalledSkills();
      const departments = [...new Set(allSkills.filter(s => s.type === 'agency-agent').map(s => s.department || 'other'))];
      return jsonResponse(res, { 
        success: true, 
        departments: departments.map(d => ({ id: d, name: departmentNames[d] || d }))
      });
    }

    return false;
  };
}

module.exports = { registerSkillsRoutes };
