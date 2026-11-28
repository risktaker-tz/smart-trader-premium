const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const owner = 'risktakertz';
const repo = 'SMART-TRADERS';
const branch = 'main';

const excludedDirs = new Set([
    '.git',
    '.vercel',
    'dist',
    'node_modules',
]);

const excludedFiles = new Set([
    '.env',
]);

const excludedFilePatterns = [
    /^phone_.*\.png$/i,
    /^SMART-TRADERS.*\.zip$/i,
];

const binaryExtensions = new Set([
    '.cur',
    '.gif',
    '.ico',
    '.jpeg',
    '.jpg',
    '.mp3',
    '.mp4',
    '.ogg',
    '.otf',
    '.png',
    '.wav',
    '.webp',
    '.woff',
    '.woff2',
]);

function shouldSkip(name, fullPath) {
    if (excludedFiles.has(name)) return true;
    if (excludedFilePatterns.some(pattern => pattern.test(name))) return true;
    const rel = path.relative(root, fullPath).replace(/\\/g, '/');
    if (!rel || rel.startsWith('../')) return true;
    return false;
}

function collectFiles(dir, out = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (excludedDirs.has(entry.name)) continue;
            collectFiles(fullPath, out);
            continue;
        }
        if (!entry.isFile()) continue;
        if (shouldSkip(entry.name, fullPath)) continue;
        out.push(fullPath);
    }
    return out;
}

function gh(args, input) {
    const result = spawnSync('gh', args, {
        cwd: root,
        input,
        encoding: 'utf8',
        maxBuffer: 1024 * 1024 * 200,
    });
    if (result.status !== 0) {
        throw new Error(`gh ${args.join(' ')} failed\nSTDOUT:\n${result.stdout}\nSTDERR:\n${result.stderr}`);
    }
    return result.stdout.trim();
}

function ghJson(args, input) {
    const text = gh(args, input);
    return text ? JSON.parse(text) : null;
}

function createBlob(filePath, index, total) {
    const rel = path.relative(root, filePath).replace(/\\/g, '/');
    const ext = path.extname(filePath).toLowerCase();
    const isBinary = binaryExtensions.has(ext);
    const content = isBinary ? fs.readFileSync(filePath).toString('base64') : fs.readFileSync(filePath, 'utf8');
    const payload = JSON.stringify({
        content,
        encoding: isBinary ? 'base64' : 'utf-8',
    });
    const blob = ghJson(['api', `repos/${owner}/${repo}/git/blobs`, '--input', '-'], payload);
    if (!blob?.sha) throw new Error(`No blob SHA returned for ${rel}`);
    if (index % 10 === 0 || index === total) {
        console.log(`Uploaded binary blobs: ${index}/${total}`);
    }
    return {
        path: rel,
        mode: '100644',
        type: 'blob',
        sha: blob.sha,
    };
}

function main() {
    const files = collectFiles(root).sort((a, b) => a.localeCompare(b));
    console.log(`Publishing ${files.length} source files to ${owner}/${repo}:${branch}`);

    const ref = ghJson(['api', `repos/${owner}/${repo}/git/ref/heads/${branch}`]);
    const parentSha = ref?.object?.sha;
    if (!parentSha) throw new Error(`Could not read ${branch} ref`);

    const binaryFiles = files.filter(file => binaryExtensions.has(path.extname(file).toLowerCase()));
    const textFiles = files.filter(file => !binaryExtensions.has(path.extname(file).toLowerCase()));
    console.log(`Text files: ${textFiles.length}; binary files: ${binaryFiles.length}`);

    const binaryEntries = binaryFiles.map((file, idx) => createBlob(file, idx + 1, binaryFiles.length));
    const textEntries = textFiles.map(file => ({
        path: path.relative(root, file).replace(/\\/g, '/'),
        mode: '100644',
        type: 'blob',
        content: fs.readFileSync(file, 'utf8'),
    }));

    let treeSha = undefined;
    const allEntries = [...textEntries, ...binaryEntries];
    const chunkSize = 175;
    for (let start = 0; start < allEntries.length; start += chunkSize) {
        const chunk = allEntries.slice(start, start + chunkSize);
        const payload = treeSha ? { base_tree: treeSha, tree: chunk } : { tree: chunk };
        const tree = ghJson(['api', `repos/${owner}/${repo}/git/trees`, '--input', '-'], JSON.stringify(payload));
        if (!tree?.sha) throw new Error(`Could not create git tree chunk starting at ${start}`);
        treeSha = tree.sha;
        console.log(`Created tree chunk ${Math.min(start + chunk.length, allEntries.length)}/${allEntries.length}`);
    }
    if (!treeSha) throw new Error('Could not create git tree');

    const commit = ghJson(
        ['api', `repos/${owner}/${repo}/git/commits`, '--input', '-'],
        JSON.stringify({
            message: 'Sync full SMART TRADERS source',
            tree: treeSha,
            parents: [parentSha],
        })
    );
    if (!commit?.sha) throw new Error('Could not create commit');

    gh(
        ['api', `repos/${owner}/${repo}/git/refs/heads/${branch}`, '--method', 'PATCH', '--input', '-'],
        JSON.stringify({ sha: commit.sha, force: false })
    );

    console.log(`Updated ${branch} to ${commit.sha}`);
}

main();
