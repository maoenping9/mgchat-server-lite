function registerCloudRoutes(options) {
  const { skillsManager } = options;
  
  return async (req, res, url) => {
    const path = url.pathname;
    
    if (path === '/api/cloud/status' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        enabled: skillsManager?.isCloudEnabled?.() || false
      }));
      return true;
    }
    
    if (path === '/api/cloud/search' && req.method === 'POST') {
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', async () => {
        try {
          const { query, limit, categories, includeCloud } = JSON.parse(body);
          const result = await skillsManager?.searchCloudSkills?.(query, {
            limit: limit || 20,
            categories,
            includeCloud
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result || { success: false, error: '云端社区未初始化' }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return true;
    }
    
    if (path === '/api/cloud/download' && req.method === 'POST') {
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', async () => {
        try {
          const { cloudSkillId } = JSON.parse(body);
          const result = await skillsManager?.downloadCloudSkill?.(cloudSkillId);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result || { success: false, error: '云端同步未初始化' }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return true;
    }
    
    if (path === '/api/cloud/upload' && req.method === 'POST') {
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', async () => {
        try {
          const { skillSlug, isPublic } = JSON.parse(body);
          const result = await skillsManager?.uploadEvolvedSkill?.(skillSlug, { isPublic });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result || { success: false, error: '云端同步未初始化' }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return true;
    }
    
    if (path === '/api/cloud/trending' && req.method === 'GET') {
      const limit = parseInt(url.searchParams.get('limit')) || 10;
      const result = await skillsManager?.getCloudTrending?.(limit);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result || { success: false, error: '云端社区未初始化' }));
      return true;
    }
    
    if (path === '/api/cloud/categories' && req.method === 'GET') {
      const result = await skillsManager?.getCloudCategories?.();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result || { success: false, error: '云端社区未初始化' }));
      return true;
    }
    
    if (path === '/api/cloud/recent' && req.method === 'GET') {
      const limit = parseInt(url.searchParams.get('limit')) || 10;
      const result = await skillsManager?.getCloudRecentSkills?.(limit);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result || { success: false, error: '云端社区未初始化' }));
      return true;
    }
    
    return false;
  };
}

module.exports = { registerCloudRoutes };
