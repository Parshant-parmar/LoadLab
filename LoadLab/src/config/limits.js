// Conservative limits for one small service instance; the backend is authoritative.
export const LIMITS=Object.freeze({
  maxVUsers:4, maxControlledDurationSeconds:120, maxBenchmarkDurationSeconds:180,
  maxBenchmarkRequests:100, benchmarkCounts:Object.freeze([50,100]), maxControlledRequests:200,
  minIntervalMs:500, maxIntervalMs:10000, minTimeoutMs:500, maxTimeoutMs:10000,
  benchmarkIntervalMs:1000, benchmarkTimeoutMs:5000, maxAdvancedTests:1,
  globalAdvancedDispatchIntervalMs:500, maxResponseBytes:1024*1024,
  verificationFileBytes:8192, verificationHtmlBytes:262144, verificationTimeoutMs:7000,
  verificationValidityMs:7*86400000, verificationGlobalIntervalMs:1000,
  verificationTargetIntervalMs:5000, verificationConcurrent:2, verificationWindowMs:60000, verificationWindowLimit:5,
  leaseMs:240000, advancedCooldownMs:30000, snapshotIntervalMs:5000, errorStopMinimum:10, errorStopFraction:0.5,
  quickMaxRequests:3, quickIntervalMs:1000, quickTimeoutMs:10000, quickConcurrent:2,
  quickGlobalIntervalMs:5000, quickUserIntervalMs:30000, quickIpIntervalMs:30000,
  quickTargetIntervalMs:60000, limiterRetentionMs:3600000, demoTimeoutMs:5000, demoDelayMs:400,
  apiWindowMs:900000, apiWindowLimit:300, authWindowLimit:20
});
