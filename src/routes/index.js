const { registerHealthRoutes } = require('./health');
const { registerSkillsRoutes } = require('./skills');
const { registerVikingRoutes } = require('./viking');
const { registerGroupsRoutes } = require('./groups');
const { registerUploadRoutes } = require('./upload');
const { registerRagRoutes } = require('./rag');
const { registerToolsRoutes } = require('./tools');
const { registerProxyRoutes } = require('./proxy');
const { registerBudgetRoutes } = require('./budget');
const { registerNotificationRoutes } = require('./notification');
const { registerProviderRoutes } = require('./provider');
const { registerSessionRoutes } = require('./session');
const { registerCronRoutes } = require('./cron');
const { registerPairingRoutes } = require('./pairing');
const { registerSecretsRoutes } = require('./secrets');
const { registerRosterRoutes } = require('./roster');
const { registerTokenRoutes } = require('./token');
const { registerSystemRoutes } = require('./system');
const { registerPromptRoutes } = require('./prompt');
const { registerConfigRoutes } = require('./config');
const { registerMemoryBridgeRoutes } = require('./memory-bridge');
const { registerCodeSearchRoutes } = require('./code-search');
const { registerAgentToolsRoutes } = require('./agent-tools');
const { registerMCPRoutes } = require('./mcp');
const { registerCLIRoutes } = require('./cli');
const { registerSearchRoutes } = require('./search');
const { registerEvolutionRoutes } = require('./evolution');
const { registerCloudRoutes } = require('./cloud-community');

function registerAllRoutes(options) {
  const routeHandlers = [
    registerHealthRoutes(options),
    registerSkillsRoutes(options),
    registerVikingRoutes(options),
    registerGroupsRoutes(options),
    registerUploadRoutes(options),
    registerRagRoutes(options),
    registerToolsRoutes(options),
    registerProxyRoutes(options),
    registerBudgetRoutes(options),
    registerNotificationRoutes(options),
    registerProviderRoutes(options),
    registerSessionRoutes(options),
    registerCronRoutes(options),
    registerPairingRoutes(options),
    registerSecretsRoutes(options),
    registerRosterRoutes(options),
    registerTokenRoutes(options),
    registerSystemRoutes(options),
    registerPromptRoutes(options),
    registerConfigRoutes(options),
    registerMemoryBridgeRoutes(options),
    registerCodeSearchRoutes(options),
    registerAgentToolsRoutes(options),
    registerMCPRoutes(options),
    registerCLIRoutes(options),
    registerSearchRoutes(options),
    registerEvolutionRoutes(options),
    registerCloudRoutes(options)
  ];

  return async (req, res, url) => {
    for (const handler of routeHandlers) {
      const handled = await handler(req, res, url);
      if (handled) return true;
    }
    return false;
  };
}

module.exports = { 
  registerAllRoutes,
  registerHealthRoutes,
  registerSkillsRoutes,
  registerVikingRoutes,
  registerGroupsRoutes,
  registerUploadRoutes,
  registerRagRoutes,
  registerToolsRoutes,
  registerProxyRoutes,
  registerBudgetRoutes,
  registerNotificationRoutes,
  registerProviderRoutes,
  registerSessionRoutes,
  registerCronRoutes,
  registerPairingRoutes,
  registerSecretsRoutes,
  registerRosterRoutes,
  registerTokenRoutes,
  registerSystemRoutes,
  registerPromptRoutes,
  registerConfigRoutes,
  registerMemoryBridgeRoutes,
  registerMCPRoutes,
  registerCLIRoutes,
  registerSearchRoutes,
  registerEvolutionRoutes,
  registerCloudRoutes
};
