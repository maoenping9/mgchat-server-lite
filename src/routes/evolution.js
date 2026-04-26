function registerEvolutionRoutes(options) {
  const { skillsManager } = options;
  
  return async (req, res, url) => {
    const path = url.pathname;
    
    if (path === '/api/evolution/enabled' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ 
        success: true, 
        enabled: skillsManager?.isEvolutionEnabled?.() || false 
      }));
      return true;
    }
    
    if (path === '/api/evolution/enabled' && req.method === 'POST') {
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', async () => {
        try {
          const { enabled } = JSON.parse(body);
          skillsManager?.setEvolutionEnabled?.(enabled);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ 
            success: true, 
            enabled: skillsManager?.isEvolutionEnabled?.() || false 
          }));
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return true;
    }
    
    if (path === '/api/evolution/dashboard' && req.method === 'GET') {
      const dashboard = await skillsManager?.getEvolutionDashboard?.();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, dashboard }));
      return true;
    }
    
    if (path.startsWith('/api/evolution/stats/') && req.method === 'GET') {
      const skillSlug = path.split('/')[4];
      const stats = skillsManager?.getEvolutionStats?.(skillSlug);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, stats }));
      return true;
    }
    
    if (path.startsWith('/api/evolution/health/') && req.method === 'GET') {
      const skillSlug = path.split('/')[4];
      const health = await skillsManager?.getSkillHealth?.(skillSlug);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, health }));
      return true;
    }
    
    if (path.startsWith('/api/evolution/versions/') && req.method === 'GET') {
      const skillSlug = path.split('/')[4];
      const limit = parseInt(url.searchParams.get('limit')) || 20;
      const versions = skillsManager?.getVersionHistory?.(skillSlug, limit);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, versions }));
      return true;
    }
    
    if (path === '/api/evolution/trigger' && req.method === 'POST') {
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', async () => {
        try {
          const { skillSlug, type, reason } = JSON.parse(body);
          const result = await skillsManager?.triggerEvolution?.(skillSlug, type, reason);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result || { success: false, error: '进化引擎未初始化' }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return true;
    }
    
    if (path === '/api/evolution/rollback' && req.method === 'POST') {
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', async () => {
        try {
          const { skillSlug, targetVersion } = JSON.parse(body);
          const result = await skillsManager?.rollbackSkill?.(skillSlug, targetVersion);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result || { success: false, error: '进化引擎未初始化' }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return true;
    }
    
    if (path === '/api/evolution/record-execution' && req.method === 'POST') {
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', async () => {
        try {
          const { skillSlug, result } = JSON.parse(body);
          const evolutionResult = await skillsManager?.recordExecution?.(skillSlug, result || {});
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, evolutionResult }));
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return true;
    }
    
    return false;
  };
}

module.exports = { registerEvolutionRoutes };
