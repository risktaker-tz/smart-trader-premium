const { writeFileSync } = require('node:fs');
const { join } = require('node:path');

const commit = process.env.WORKERS_CI_COMMIT_SHA;
if (commit) {
    if (!/^[a-f0-9]{40}$/.test(commit)) {
        throw new Error('Workers Builds supplied an invalid commit SHA');
    }
    const path = join(__dirname, '..', 'dist', 'release.json');
    writeFileSync(path, JSON.stringify({ commit }) + '\n');
}
