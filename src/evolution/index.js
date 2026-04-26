const { EvolutionScheduler } = require('./evolution-scheduler');
const { FeishuNotifier } = require('./feishu-notifier');
const { FeishuPoller } = require('./feishu-poller');
const { FeishuWebSocket } = require('./feishu-websocket');
const { FeishuLM2ClawBridge } = require('./feishu-lm2claw-bridge');
const { ClawFeedClient } = require('./clawfeed-client');
const { AutoResearchEngine } = require('./auto-research-engine');
const { CheckpointManager } = require('./checkpoint-manager');
const { SandboxManager } = require('./sandbox-manager');
const evolutionConfig = require('../config/evolution-config');

let schedulerInstance = null;
let bridgeInstance = null;

async function initializeEvolutionSystem(options = {}) {
  if (!evolutionConfig.evolution.enabled) {
    console.log('[Evolution] System disabled');
    return null;
  }

  if (schedulerInstance) {
    console.log('[Evolution] Already initialized');
    return schedulerInstance;
  }

  try {
    schedulerInstance = await new EvolutionScheduler(options).initialize();
    
    bridgeInstance = new FeishuLM2ClawBridge();
    bridgeInstance.onCommand(async (command, msg) => {
      if (schedulerInstance) {
        await schedulerInstance.handlePollerCommand(command, msg);
      }
    });
    bridgeInstance.connect();
    
    console.log('[Evolution] System initialized successfully');
    return schedulerInstance;
  } catch (error) {
    console.error('[Evolution] Failed to initialize:', error.message);
    throw error;
  }
}

function getScheduler() {
  return schedulerInstance;
}

function getBridge() {
  return bridgeInstance;
}

function stopEvolutionSystem() {
  if (bridgeInstance) {
    bridgeInstance.disconnect();
    bridgeInstance = null;
  }
  if (schedulerInstance) {
    schedulerInstance.stop();
    schedulerInstance = null;
  }
}

module.exports = {
  EvolutionScheduler,
  FeishuNotifier,
  FeishuPoller,
  FeishuWebSocket,
  FeishuLM2ClawBridge,
  ClawFeedClient,
  AutoResearchEngine,
  CheckpointManager,
  SandboxManager,
  evolutionConfig,
  initializeEvolutionSystem,
  getScheduler,
  getBridge,
  stopEvolutionSystem
};
