const { successResponse, errorResponse, jsonResponse, parseRequestBody } = require('../utils/response');
const { log } = require('../utils/logger');

function registerPromptRoutes(options) {
  const { promptTemplateManager } = options;

  return async (req, res, url) => {
    if (url.pathname === '/api/prompt/enhance' && req.method === 'POST') {
      try {
        const body = await parseRequestBody(req);
        const { input, options: enhanceOptions } = body;
        
        if (!input) {
          return errorResponse(res, 'Missing input parameter', 400);
        }

        const bestMatch = promptTemplateManager.findBestMatch(input, enhanceOptions || {});
        let enhancedPrompt = input;
        
        if (bestMatch && bestMatch.template) {
          enhancedPrompt = promptTemplateManager.generateEnhancedPrompt(input, [], bestMatch.template);
        } else {
          enhancedPrompt = promptTemplateManager.generateEnhancedPrompt(input, [], null);
        }

        return jsonResponse(res, { 
          success: true, 
          originalInput: input,
          enhancedPrompt,
          matchedTemplate: bestMatch?.template || null
        });
      } catch (e) {
        log('ERROR', `Prompt enhance error: ${e.message}`);
        return errorResponse(res, e.message, 500);
      }
    }

    if (url.pathname === '/api/prompt/templates' && req.method === 'GET') {
      try {
        const templates = promptTemplateManager.getTemplates();
        return jsonResponse(res, { success: true, templates });
      } catch (e) {
        return errorResponse(res, e.message, 500);
      }
    }

    if (url.pathname === '/api/prompt/templates' && req.method === 'POST') {
      try {
        const body = await parseRequestBody(req);
        const template = promptTemplateManager.createTemplate(body);
        return jsonResponse(res, { success: true, template });
      } catch (e) {
        return errorResponse(res, e.message, 400);
      }
    }

    if (url.pathname.startsWith('/api/prompt/templates/') && req.method === 'PUT') {
      try {
        const templateId = url.pathname.substring('/api/prompt/templates/'.length);
        const body = await parseRequestBody(req);
        const template = promptTemplateManager.updateTemplate(templateId, body);
        return jsonResponse(res, { success: true, template });
      } catch (e) {
        return errorResponse(res, e.message, 500);
      }
    }

    if (url.pathname.startsWith('/api/prompt/templates/') && req.method === 'DELETE') {
      try {
        const templateId = url.pathname.substring('/api/prompt/templates/'.length);
        promptTemplateManager.deleteTemplate(templateId);
        return jsonResponse(res, { success: true });
      } catch (e) {
        return errorResponse(res, e.message, 500);
      }
    }

    if (url.pathname === '/api/prompt/search' && req.method === 'GET') {
      try {
        const query = url.searchParams.get('q') || '';
        const templates = promptTemplateManager.searchTemplates(query);
        return jsonResponse(res, { success: true, templates });
      } catch (e) {
        return errorResponse(res, e.message, 500);
      }
    }

    if (url.pathname === '/api/prompt/categories' && req.method === 'GET') {
      try {
        const categories = promptTemplateManager.getCategories();
        return jsonResponse(res, { success: true, categories });
      } catch (e) {
        return errorResponse(res, e.message, 500);
      }
    }

    return false;
  };
}

module.exports = { registerPromptRoutes };
