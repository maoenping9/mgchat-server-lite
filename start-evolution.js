const { initializeEvolutionSystem } = require('./src/evolution');

async function main() {
  console.log('[EvolutionSystem] Starting...');
  
  try {
    const scheduler = await initializeEvolutionSystem();
    
    console.log('[EvolutionSystem] Started successfully');
    console.log('[EvolutionSystem] Scheduled tasks:');
    console.log('  - 每小时状态报告: 整点');
    console.log('  - 发现任务: 每6小时');
    console.log('  - 审批提醒: 07:00, 18:00');
    console.log('  - 实验训练: 凌晨2点');
    console.log('');
    console.log('Press Ctrl+C to stop.');
    
    process.on('SIGINT', async () => {
      console.log('\n[EvolutionSystem] Shutting down...');
      const { stopEvolutionSystem } = require('./src/evolution');
      await stopEvolutionSystem();
      process.exit(0);
    });
    
    process.on('SIGTERM', async () => {
      console.log('\n[EvolutionSystem] Shutting down...');
      const { stopEvolutionSystem } = require('./src/evolution');
      await stopEvolutionSystem();
      process.exit(0);
    });
    
  } catch (error) {
    console.error('[EvolutionSystem] Failed to start:', error);
    process.exit(1);
  }
}

main();
