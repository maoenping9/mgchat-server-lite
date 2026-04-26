module.exports = {
  cloudCommunity: {
    enabled: !!process.env.OPENSPACE_API_KEY,
    baseUrl: process.env.OPENSPACE_BASE_URL || 'https://open-space.cloud/api',
    apiKey: process.env.OPENSPACE_API_KEY || '',
    
    sync: {
      autoSync: false,
      syncIntervalHours: 24,
      conflictResolution: 'local'
    },
    
    search: {
      defaultLimit: 20,
      maxLimit: 100,
      timeout: 30000,
      cacheTTL: 300000
    },
    
    upload: {
      defaultPublic: true,
      includeMetadata: true
    }
  }
};
