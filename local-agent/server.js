// The local agent has one implementation: scripts/local-agent.js.
// This file only starts it, so the two copies can no longer drift apart.
import('../scripts/local-agent.js').catch((error) => {
    console.error('Failed to start the local agent:', error);
    process.exitCode = 1;
});
