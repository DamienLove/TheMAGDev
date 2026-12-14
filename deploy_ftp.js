import * as ftp from 'basic-ftp';
import fs from 'fs';
import path from 'path';

function readEnv(name, fallback = undefined) {
    const value = process.env[name];
    return value === undefined || value === "" ? fallback : value;
}

function parseBool(value, fallback = false) {
    if (value === undefined) return fallback;
    const normalized = String(value).trim().toLowerCase();
    if (["1", "true", "yes", "y", "on"].includes(normalized)) return true;
    if (["0", "false", "no", "n", "off"].includes(normalized)) return false;
    return fallback;
}

function listLocalFiles(root, base = '', out = []) {
    const current = path.join(root, base);
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const rel = base ? `${base}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
            listLocalFiles(root, rel, out);
        } else {
            out.push(rel);
        }
    }
    return out;
}

function listLocalDirs(files) {
    const dirs = new Set();
    for (const file of files) {
        const parts = file.split('/');
        parts.pop();
        for (let i = 1; i <= parts.length; i += 1) {
            dirs.add(parts.slice(0, i).join('/'));
        }
    }
    return dirs;
}

async function collectRemoteFiles(client, remoteRoot) {
    const files = [];
    const dirs = [];

    const walk = async (rel) => {
        const target = rel ? `${remoteRoot}/${rel}` : remoteRoot;
        const items = await client.list(target);
        for (const item of items) {
            const childRel = rel ? `${rel}/${item.name}` : item.name;
            if (item.isDirectory) {
                dirs.push(childRel);
                await walk(childRel);
            } else {
                files.push(childRel);
            }
        }
    };

    await walk('');
    return { files, dirs };
}

async function deploy() {
    const client = new ftp.Client();
    client.ftp.timeout = 120000;
    // client.ftp.verbose = true; // Turn on if debugging is needed

    const localRoot = 'dist';

    try {
        const host = readEnv("FTP_HOST");
        const user = readEnv("FTP_USER");
        const password = readEnv("FTP_PASS");
        const port = Number(readEnv("FTP_PORT", "21"));
        const secure = parseBool(readEnv("FTP_SECURE"), false);
        const rejectUnauthorized = parseBool(readEnv("FTP_REJECT_UNAUTHORIZED"), true);
        const remotePath = readEnv("FTP_PATH", "/");
        const dryRun = parseBool(readEnv("FTP_DRY_RUN"), false);

        if (!host || !user || !password) {
            throw new Error("Missing FTP config. Set FTP_HOST, FTP_USER, and FTP_PASS.");
        }

        if (!fs.existsSync(localRoot)) {
            throw new Error(`Local folder '${localRoot}' not found. Run the build first.`);
        }

        const localFiles = listLocalFiles(localRoot);
        const localDirs = listLocalDirs(localFiles);

        await client.access({
            host,
            user,
            password,
            port,
            secure,
            secureOptions: { rejectUnauthorized }
        });

        console.log("Connected to FTP.");

        await client.cd("/");
        await client.ensureDir(remotePath);
        await client.cd(remotePath);

        if (dryRun) {
            console.log(`[dry run] ${localFiles.length} local files would be uploaded to '${remotePath}'.`);
            const remote = await collectRemoteFiles(client, '.');
            const stale = remote.files.filter((file) => !localFiles.includes(file));
            console.log(`[dry run] ${stale.length} remote files would be removed.`);
            remote.files.forEach((file) => console.log(`  keep/upload ${file}`));
            stale.forEach((file) => console.log(`  remove ${file}`));
            return;
        }

        // Upload first. If an upload fails, the live site keeps its current files.
        for (const file of localFiles) {
            const remoteFile = `${remotePath.replace(/\/$/, '')}/${file}`;
            await client.uploadFrom(path.join(localRoot, file), remoteFile);
        }
        console.log(`Uploaded ${localFiles.length} files.`);

        // Remove only files that are no longer part of the build.
        const remote = await collectRemoteFiles(client, '.');
        const staleFiles = remote.files.filter((file) => !localFiles.includes(file));
        for (const file of staleFiles) {
            await client.remove(`${remotePath.replace(/\/$/, '')}/${file}`);
        }
        console.log(`Removed ${staleFiles.length} stale files.`);

        // Remove directories that are no longer part of the build, deepest first.
        const staleDirs = remote.dirs
            .filter((dir) => !localDirs.has(dir))
            .sort((a, b) => b.split('/').length - a.split('/').length);
        for (const dir of staleDirs) {
            await client.removeDir(`${remotePath.replace(/\/$/, '')}/${dir}`);
        }
        if (staleDirs.length > 0) {
            console.log(`Removed ${staleDirs.length} stale folders.`);
        }

        console.log("Upload complete!");
    } catch (err) {
        console.error("FTP Error:", err);
        process.exitCode = 1;
    } finally {
        client.close();
    }
}

deploy();
